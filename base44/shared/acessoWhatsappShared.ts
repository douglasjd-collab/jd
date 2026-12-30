// ═══════════════════════════════════════════════════════════════════════════
// Autorização de WhatsApp por colaborador e por conexão.
//
// Regra central usada por todas as funções de backend e espelhada na RLS de
// ConversaWhatsapp/MensagemWhatsapp (campo whatsapp_permissoes_json do usuário):
//   - nenhuma configuração gravada  -> acesso ao comportamento anterior (livre)
//   - sem_acesso   -> nada daquela conexão
//   - atribuidas   -> somente conversas atribuídas/transferidas para ele
//   - todas        -> todas as conversas daquela conexão (nunca de outra)
//
// A conexão da conversa (connection_id) é sempre a fonte de verdade: o envio,
// o histórico, os anexos e os contadores seguem a conexão da conversa e nunca
// um seletor global.
// ═══════════════════════════════════════════════════════════════════════════

export type NivelWhatsapp = 'sem_acesso' | 'atribuidas' | 'transferidas' | 'todas';

export interface AcessoWhatsapp {
  irrestrito: boolean;
  mapa: Record<string, NivelWhatsapp>;
  conexoesPermitidas: string[];
  identidades: string[];
  // true quando não foi possível ler as permissões gravadas. Listagens usam
  // este sinal para falhar fechado em vez de devolver tudo.
  erroLeitura?: boolean;
}

export function parseMapaPermissoes(bruto: any): Record<string, NivelWhatsapp> {
  try {
    const obj = typeof bruto === 'string' ? JSON.parse(bruto || '{}') : (bruto || {});
    if (!obj || typeof obj !== 'object') return {};
    const limpo: Record<string, NivelWhatsapp> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v === 'sem_acesso' || v === 'atribuidas' || v === 'transferidas' || v === 'todas') limpo[k] = v;
    }
    return limpo;
  } catch (_) {
    return {};
  }
}

function parseLista(bruto: any): string[] {
  try {
    const arr = typeof bruto === 'string' ? JSON.parse(bruto || '[]') : (bruto || []);
    return Array.isArray(arr) ? arr.filter(Boolean).map(String) : [];
  } catch (_) {
    return [];
  }
}

// O token de serviço tem uma cota única de leituras por minuto, compartilhada
// por todas as funções do app. Quando ela estoura (429), esperamos o tempo
// indicado na mensagem e tentamos de novo — assim o envio não falha à toa.
function esperaDo429(erro: any): number | null {
  const status = Number(erro?.status ?? erro?.response?.status);
  const texto = String(erro?.message || erro?.response?.data?.error || '');
  if (status !== 429 && !/rate limit/i.test(texto)) return null;
  const achou = /retry after (\d+(?:\.\d+)?)\s*s/i.exec(texto);
  const segundos = achou ? Number(achou[1]) : 2;
  return Math.min(Math.max(segundos, 1), 8) * 1000;
}

export async function lerComEspera<T>(fn: () => Promise<T>, tentativas = 2): Promise<T> {
  let ultimoErro: any;
  for (let i = 0; i <= tentativas; i++) {
    try {
      return await fn();
    } catch (erro) {
      ultimoErro = erro;
      const espera = i < tentativas ? esperaDo429(erro) : null;
      if (espera === null) throw erro;
      await new Promise((resolve) => setTimeout(resolve, espera));
    }
  }
  throw ultimoErro;
}

// Cache curto das permissões por usuário/empresa: evita repetir as mesmas
// leituras a cada chamada próxima (envio, contadores, histórico).
const cacheAcesso = new Map<string, { em: number; valor: AcessoWhatsapp }>();
const VALIDADE_CACHE_ACESSO_MS = 20000;

// Identidades do usuário dentro do CRM: id de autenticação + ids de colaborador
// vinculados (as conversas guardam o responsável pelo id do Colaborador).
export async function resolverIdentidades(db: any, user: any, empresaId: string): Promise<string[]> {
  const ids = new Set<string>();
  if (user?.id) ids.add(String(user.id));
  if (user?.user_id) ids.add(String(user.user_id));
  if (user?.colaborador_id) ids.add(String(user.colaborador_id));
  try {
    const colabs = await lerComEspera(() => db.Colaborador.filter({ user_id: user.id }, '-created_date', 20));
    for (const c of colabs) {
      if (!c?.id) continue;
      if (c.empresa_id && empresaId && c.empresa_id !== empresaId) continue;
      ids.add(String(c.id));
    }
  } catch (_) { /* sem colaborador vinculado */ }
  return [...ids];
}

// Carrega o nível de acesso do usuário por conexão. A fonte principal são os
// registros de PermissaoWhatsappColaborador; o mapa gravado no usuário serve de
// espelho para a RLS e como fallback quando a entidade não responde.
export async function carregarAcessoWhatsapp({ db, user, empresaId }: { db: any; user: any; empresaId: string }): Promise<AcessoWhatsapp> {
  const chaveCache = `${empresaId}|${user?.id || ''}`;
  const guardado = cacheAcesso.get(chaveCache);
  if (guardado && Date.now() - guardado.em < VALIDADE_CACHE_ACESSO_MS) return guardado.valor;

  const mapaUsuario = parseMapaPermissoes(user?.whatsapp_permissoes_json || user?.data?.whatsapp_permissoes_json);
  const identidades = await resolverIdentidades(db, user, empresaId);

  let configs: any[] = [];
  let erroLeitura = false;
  try {
    configs = await lerComEspera(() => db.PermissaoWhatsappColaborador.filter(
      { empresa_id: empresaId, colaborador_user_id: user.id, ativo: true },
      '-updated_date',
      500
    ));
  } catch (_) {
    configs = [];
    erroLeitura = true;
  }

  const mapa: Record<string, NivelWhatsapp> = { ...mapaUsuario };
  // configs vem ordenado do mais recente para o mais antigo: o primeiro
  // registro de cada conexão é o válido (evita que uma configuração antiga
  // sobrescreva a atual).
  const lidas = new Set<string>();
  for (const c of configs) {
    if (!c?.connection_id || lidas.has(c.connection_id)) continue;
    lidas.add(c.connection_id);
    mapa[c.connection_id] = c.nivel_acesso;
  }

  const irrestrito = Object.keys(mapa).length === 0;
  const conexoesPermitidas = Object.entries(mapa)
    .filter(([, nivel]) => nivel !== 'sem_acesso')
    .map(([id]) => id);

  const resultado = { irrestrito, mapa, conexoesPermitidas, identidades, erroLeitura };
  if (!erroLeitura) {
    cacheAcesso.set(chaveCache, { em: Date.now(), valor: resultado });
    if (cacheAcesso.size > 200) cacheAcesso.delete(cacheAcesso.keys().next().value);
  }
  return resultado;
}

export function nivelNaConexao(acesso: AcessoWhatsapp, connectionId?: string | null): NivelWhatsapp {
  if (acesso.irrestrito) return 'todas';
  const nivel = acesso.mapa[String(connectionId || '')];
  return nivel || 'sem_acesso';
}

// A conversa é acessível? Vale para listagem, histórico, anexos, busca,
// contadores e envio — sempre pela conexão da própria conversa.
export function podeAcessarConversa(acesso: AcessoWhatsapp, conversa: any): boolean {
  if (!conversa || acesso.erroLeitura) return false;
  if (acesso.irrestrito) return true;

  const nivel = nivelNaConexao(acesso, conversa.connection_id);
  if (nivel === 'todas') return true;
  if (nivel === 'transferidas') {
    return !!conversa.transferencia_ativa_user_id &&
      acesso.identidades.includes(String(conversa.transferencia_ativa_user_id));
  }
  if (nivel !== 'atribuidas') return false;

  const meus = new Set(acesso.identidades);
  const tem = (v: any) => !!v && meus.has(String(v));

  if (tem(conversa.usuario_responsavel_id)) return true;
  // Conversa devolvida para a fila: sem responsável ativo, o acesso pontual
  // concedido por transferência não expõe mais a conversa.
  if (!conversa.responsavel_id) return false;
  if (tem(conversa.responsavel_id)) return true;
  if (tem(conversa.atendimento_transferido_para_id)) return true;
  return parseLista(conversa.acesso_pontual_user_ids_json).some(tem);
}

// Carrega a conversa com service role e valida o acesso do usuário.
// Retorna { conversa } ou { erro, status } para a função responder.
export async function carregarConversaAutorizada({ base44, user, conversaId, consultarCanalDireto = false }: {
  base44: any; user: any; conversaId: string; consultarCanalDireto?: boolean;
}) {
  if (!conversaId) return { erro: 'conversa_id é obrigatório', status: 400 } as const;
  const db = base44.asServiceRole.entities;
  let conversa;
  // Envio interativo: preferir as leituras autenticadas do próprio atendente
  // (RLS), poupando a cota de serviço usada pela sincronização. A validação
  // de empresa e da permissão atual da instância continua obrigatória.
  if (consultarCanalDireto && base44.entities?.ConversaWhatsapp) {
    try { conversa = await base44.entities.ConversaWhatsapp.get(conversaId); } catch (_) { /* fallback com autorização explícita abaixo */ }
  }
  try {
    if (!conversa) conversa = await lerComEspera(() => db.ConversaWhatsapp.get(conversaId), consultarCanalDireto ? 0 : 2);
  } catch (erro: any) {
    if (consultarCanalDireto && Number(erro?.status ?? erro?.response?.status) === 429) {
      return { erro: 'Limite temporário de consultas ao CRM', status: 429 } as const;
    }
    if (consultarCanalDireto && (erro?.status ?? erro?.response?.status) !== 404) {
      return { erro: 'Não foi possível consultar esta conversa agora', status: 503 } as const;
    }
  }
  if (!conversa) return { erro: 'Conversa não encontrada', status: 404 } as const;

  const isGlobal = ['super_admin', 'master'].includes(user?.perfil || '');
  if (!isGlobal) {
    const empresaUsuario = user?.empresa_id || user?.data?.empresa_id || null;
    const pertence = empresaUsuario
      ? conversa.empresa_id === empresaUsuario
      : (await lerComEspera(() => db.Colaborador.filter({
          empresa_id: conversa.empresa_id, user_id: user.id, status: 'ativo',
        }, 'id', 1))).length > 0;
    if (!pertence) {
      return { erro: 'Sem permissão para esta conversa', status: 403, motivo: 'empresa' } as const;
    }

    if (consultarCanalDireto && conversa.connection_id) {
      let config;
      const filtroCanal = {
        empresa_id: conversa.empresa_id,
        colaborador_user_id: user.id,
        connection_id: conversa.connection_id,
        ativo: true,
      };
      // RLS permite ao usuário ler sua própria permissão; não usar cache nem
      // confiar em parâmetros de canal enviados pelo navegador.
      if (base44.entities?.PermissaoWhatsappColaborador) {
        try { [config] = await base44.entities.PermissaoWhatsappColaborador.filter(filtroCanal, '-updated_date', 1); } catch (_) { /* serviço como fallback */ }
      }
      try {
        if (!config) [config] = await lerComEspera(() => db.PermissaoWhatsappColaborador.filter(filtroCanal, '-updated_date', 1), 0);
      } catch (erro: any) {
        if (Number(erro?.status ?? erro?.response?.status) === 429) {
          return { erro: 'Limite temporário de consultas ao CRM', status: 429 } as const;
        }
      }
      if (config) {
        const nivel = config.nivel_acesso;
        const identidades = nivel === 'todas' || nivel === 'sem_acesso'
          ? [] : await resolverIdentidades(db, user, conversa.empresa_id);
        const acesso = {
          mapa: { [conversa.connection_id]: nivel },
          irrestrito: false,
          conexoesPermitidas: nivel === 'sem_acesso' ? [] : [conversa.connection_id],
          identidades,
        };
        return podeAcessarConversa(acesso, conversa)
          ? { conversa } as const
          : { erro: 'Sem permissão para esta conversa', status: 403, motivo: 'canal' } as const;
      }
    }

    const acesso = await carregarAcessoWhatsapp({ db, user, empresaId: conversa.empresa_id });
    if (acesso.erroLeitura && consultarCanalDireto) {
      return { erro: 'Permissões temporariamente indisponíveis. Tente novamente.', status: 503 } as const;
    }
    if (!podeAcessarConversa(acesso, conversa)) {
      return { erro: 'Sem permissão para esta conversa', status: 403, motivo: 'canal' } as const;
    }
  }

  return { conversa } as const;
}

// Responsável padrão das NOVAS conversas de uma conexão (definido na tela de
// permissões por colaborador). Sem configuração, a conversa nasce sem dono e
// segue a regra anterior.
export async function responsavelPadraoDaConexao(db: any, empresaId: string, connectionId: string) {
  try {
    const configs = await db.PermissaoWhatsappColaborador.filter(
      { empresa_id: empresaId, connection_id: connectionId, responsavel_padrao: true, ativo: true },
      '-updated_date',
      5
    );
    const cfg = configs.find((c: any) => ['todas', 'atribuidas'].includes(c.nivel_acesso));
    if (!cfg?.colaborador_id) return {};
    return {
      usuario_responsavel_id: cfg.colaborador_id,
      usuario_responsavel_nome: cfg.colaborador_nome || '',
      usuario_responsavel_user_id: cfg.colaborador_user_id || null,
    };
  } catch (_) {
    return {};
  }
}