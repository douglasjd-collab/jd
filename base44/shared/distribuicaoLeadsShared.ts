// Distribuição automática de leads do Heitor.
// Cada novo contato que chega no WhatsApp é encaminhado a um vendedor
// disponível (menor carga ou rodízio). A configuração fica no registro do
// agente Heitor, no campo dados_json.distribuicao.
import { responsavelPadraoDaConexao } from './acessoWhatsappShared.ts';

// Perfis que podem receber leads.
export const PERFIS_VENDA = ['vendedor', 'colaborador_vendedor', 'gerente', 'colaborador'];

export const parse = (r: any) => { try { return JSON.parse(r?.dados_json || '{}'); } catch { return {}; } };

export function configPadrao(agente: any) {
  const d = parse(agente).distribuicao || {};
  return {
    ativo: d.ativo === true,
    connection_ids: Array.isArray(d.connection_ids) ? d.connection_ids : [],
    criterio: d.criterio === 'rodizio' ? 'rodizio' : 'balanceado',
    limite_leads: Number(d.limite_leads || 0) || 0,
    colaborador_ids: Array.isArray(d.colaborador_ids) ? d.colaborador_ids : [],
    atualizado_em: d.atualizado_em || null,
    atualizado_por_nome: d.atualizado_por_nome || '',
  };
}

// O Heitor é o agente de follow-up; o nome de apresentação identifica o cartão.
export async function agenteHeitor(db: any, empresaId: string) {
  const agentes = await db.AgenteIARegistro.filter({ empresa_id: empresaId, tipo: 'agente' }, '-updated_date', 50).catch(() => []);
  const lista = agentes || [];
  return lista.find((a: any) => String(parse(a).nome_atendimento || '').trim().toLowerCase() === 'heitor') ||
    lista.find((a: any) => parse(a).papel === 'follow_up') || null;
}

export async function salvarConfigDistribuicao(db: any, agente: any, config: any, autor: string) {
  const dados = parse(agente);
  dados.distribuicao = { ...config, atualizado_em: new Date().toISOString(), atualizado_por_nome: autor || '' };
  return db.AgenteIARegistro.update(agente.id, { dados_json: JSON.stringify(dados) });
}

// Carga atual: conversas ativas por responsável.
export async function cargaPorVendedor(db: any, empresaId: string) {
  const conversas = await db.ConversaWhatsapp.filter({ empresa_id: empresaId, status: 'ativa' }, '-data_ultima_mensagem', 2000).catch(() => []);
  const carga: Record<string, number> = {};
  const ultima: Record<string, number> = {};
  for (const c of conversas || []) {
    const id = c.responsavel_id || c.usuario_responsavel_id;
    if (!id) continue;
    carga[id] = (carga[id] || 0) + 1;
    const quando = Date.parse(c.created_date || c.data_ultima_mensagem || '') || 0;
    if (quando > (ultima[id] || 0)) ultima[id] = quando;
  }
  return { carga, ultima };
}

// Vendedores ativos com login, perfil de venda e acesso às conexões do escopo.
export async function vendedoresComCarga(db: any, empresaId: string, config: any) {
  const [colaboradores, permissoes, { carga }] = await Promise.all([
    db.Colaborador.filter({ empresa_id: empresaId, status: 'ativo' }, 'nome', 500).catch(() => []),
    db.PermissaoWhatsappColaborador.filter({ empresa_id: empresaId, ativo: true }, '-updated_date', 500).catch(() => []),
    cargaPorVendedor(db, empresaId),
  ]);
  const bloqueio = new Map<string, Set<string>>();
  for (const p of permissoes || []) {
    if (p.nivel_acesso !== 'sem_acesso') continue;
    if (!bloqueio.has(p.colaborador_id)) bloqueio.set(p.colaborador_id, new Set());
    bloqueio.get(p.colaborador_id)!.add(p.connection_id);
  }
  const escopo = config?.connection_ids?.length ? config.connection_ids : [...new Set((permissoes || []).map((p: any) => p.connection_id).filter(Boolean))];
  return (colaboradores || [])
    .filter((c: any) => PERFIS_VENDA.includes(c.perfil))
    .map((c: any) => {
      const bloqueadas = bloqueio.get(c.id) || new Set();
      const acessos = escopo.filter((id: string) => !bloqueadas.has(id));
      const autorizado = !config?.colaborador_ids?.length || config.colaborador_ids.includes(c.id);
      return {
        id: c.id,
        nome: c.nome || c.email || 'Colaborador',
        perfil: c.perfil,
        user_id: c.user_id || null,
        carga: carga[c.id] || 0,
        conexoes_acesso: acessos.length,
        recebe: Boolean(c.user_id) && autorizado && (!escopo.length || acessos.length > 0),
      };
    });
}

export async function vendedoresElegiveis(db: any, empresaId: string, connectionId: string, config: any) {
  const lista = await vendedoresComCarga(db, empresaId, { ...config, connection_ids: connectionId ? [connectionId] : [] });
  return lista.filter((v: any) => v.recebe);
}

// Balanceado: menor carga. Rodízio: quem recebeu lead há mais tempo.
export function escolherVendedor(elegiveis: any[], ultima: Record<string, number>, config: any) {
  const limite = Number(config?.limite_leads || 0);
  const disponiveis = (elegiveis || []).filter((v: any) => !limite || v.carga < limite);
  if (!disponiveis.length) return null;
  const rodizio = config?.criterio === 'rodizio';
  return [...disponiveis].sort((a: any, b: any) => {
    if (!rodizio && a.carga !== b.carga) return a.carga - b.carga;
    const ta = ultima[a.id] || 0;
    const tb = ultima[b.id] || 0;
    if (ta !== tb) return ta - tb;
    return String(a.nome || '').localeCompare(String(b.nome || ''));
  })[0];
}

const camposResponsavel = (v: any) => ({
  responsavel_id: v.id,
  responsavel_nome: v.nome || '',
  responsavel_user_id: v.user_id || null,
  usuario_responsavel_id: v.id,
  usuario_responsavel_nome: v.nome || '',
  usuario_responsavel_user_id: v.user_id || null,
});

// Chamado na criação de uma nova conversa. Sem distribuição ativa (ou sem
// vendedor disponível), mantém o responsável padrão da conexão.
export async function distribuicaoNovaConversa(db: any, empresaId: string, connectionId: string) {
  try {
    const agente = await agenteHeitor(db, empresaId);
    const config = configPadrao(agente);
    const noEscopo = config.ativo && (!config.connection_ids.length || config.connection_ids.includes(connectionId));
    if (noEscopo) {
      const elegiveis = await vendedoresElegiveis(db, empresaId, connectionId, config);
      const { ultima } = await cargaPorVendedor(db, empresaId);
      const escolhido = escolherVendedor(elegiveis, ultima, config);
      if (escolhido) return camposResponsavel(escolhido);
    }
  } catch (_) { /* segue o padrão da conexão */ }
  return await responsavelPadraoDaConexao(db, empresaId, connectionId);
}

// Distribui as conversas ativas que estão sem responsável.
export async function distribuirPendentes(db: any, empresaId: string) {
  const agente = await agenteHeitor(db, empresaId);
  const config = configPadrao(agente);
  if (!config.ativo) return { distribuidas: 0, pendentes: 0, motivo: 'desativado' };
  const conversas = await db.ConversaWhatsapp.filter({ empresa_id: empresaId, status: 'ativa' }, '-data_ultima_mensagem', 500).catch(() => []);
  const pendentes = (conversas || []).filter((c: any) =>
    !c.responsavel_id && !c.is_group && !String(c.whatsapp_id || '').includes('@g.us') &&
    (!config.connection_ids.length || config.connection_ids.includes(c.connection_id)));
  let distribuidas = 0;
  for (const conversa of pendentes.slice(0, 100)) {
    const elegiveis = await vendedoresElegiveis(db, empresaId, conversa.connection_id, config);
    const { ultima } = await cargaPorVendedor(db, empresaId);
    const escolhido = escolherVendedor(elegiveis, ultima, config);
    if (!escolhido) break;
    await db.ConversaWhatsapp.update(conversa.id, camposResponsavel(escolhido));
    distribuidas++;
  }
  return { distribuidas, pendentes: pendentes.length, motivo: distribuidas ? 'ok' : 'sem_vendedor_disponivel' };
}