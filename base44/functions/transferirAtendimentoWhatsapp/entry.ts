import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarConversaAutorizada, carregarAcessoWhatsapp, nivelNaConexao } from '../../shared/acessoWhatsappShared.ts';

// ═══════════════════════════════════════════════════════════════════════════
// Transferência de atendimento entre colaboradores.
// Mantém a conversa ABERTA, na MESMA conexão e com todo o histórico.
// Registra autor, data, origem (conexão/responsável) e destino, concede acesso
// pontual ao destino e retira o acesso operacional do responsável anterior
// quando ele não tem permissão geral (todas) naquela conexão.
// ═══════════════════════════════════════════════════════════════════════════

const TEMPO_ATENDIMENTO_MS = 30 * 60 * 1000;
const APP_URL = 'https://app.jdpromotora.com.br';

function normalizarTelefone(telefone: any): string {
  let numero = String(telefone || '').replace(/\D/g, '');
  if (!numero.startsWith('55') && numero.length >= 10 && numero.length <= 11) numero = '55' + numero;
  return numero;
}

function agoraBrasilia(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date());
}

// Mensagem que o novo responsável recebe no WhatsApp pessoal.
function montarAvisoTransferencia(conversa: any, destino: any, autorNome: string): string {
  const ultima = String(conversa.ultima_mensagem || '').trim().slice(0, 160);
  const linhas = [
    '🔔 *ATENDIMENTO TRANSFERIDO PARA VOCÊ*',
    '',
    `👤 Cliente: ${conversa.cliente_nome || 'Contato sem nome'}`,
    conversa.cliente_telefone ? `📱 Telefone: ${conversa.cliente_telefone}` : '',
    autorNome ? `🔁 Transferido por: ${autorNome}` : '',
    `🕒 ${agoraBrasilia()}`,
    ultima ? `💬 "${ultima}"` : '',
    '',
    `A conversa já está aguardando atendimento no CRM${destino?.nome ? `, ${destino.nome}` : ''}.`,
    `👉 Atender agora: ${APP_URL}/BatePapo?conversa_id=${conversa.id}`,
  ];
  return linhas.filter((l) => l !== '').join('\n');
}

function jsonArray(bruto: any): any[] {
  try {
    const arr = typeof bruto === 'string' ? JSON.parse(bruto || '[]') : (bruto || []);
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

export default async function (req: Request): Promise<Response> {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const { conversa_id, colaborador_id, motivo } = body || {};
    if (!conversa_id || !colaborador_id) {
      return Response.json({ error: 'conversa_id e colaborador_id são obrigatórios' }, { status: 400 });
    }

    const db = base44.asServiceRole.entities;
    const autorizado = await carregarConversaAutorizada({ base44, user, conversaId: conversa_id });
    if ('erro' in autorizado) return Response.json({ error: autorizado.erro }, { status: autorizado.status });
    const conversa = autorizado.conversa;

    const destino = await db.Colaborador.get(colaborador_id).catch((e: any) => (e.status === 404 ? null : Promise.reject(e)));
    if (!destino) return Response.json({ error: 'Colaborador não encontrado' }, { status: 404 });
    if (destino.empresa_id !== conversa.empresa_id) {
      return Response.json({ error: 'Colaborador de outra empresa' }, { status: 403 });
    }
    if (destino.status !== 'ativo') {
      return Response.json({ error: 'O colaborador está inativo' }, { status: 400 });
    }
    if (!destino.user_id || destino.user_id === 'pending') {
      return Response.json({ error: 'Colaborador sem usuário vinculado' }, { status: 400 });
    }

    // A conexão é a da conversa — nunca um seletor global.
    const acessoDestino = await carregarAcessoWhatsapp({ db, user: { id: destino.user_id }, empresaId: conversa.empresa_id });
    if (acessoDestino.erroLeitura) {
      return Response.json({ error: 'Não foi possível validar o acesso do colaborador ao WhatsApp' }, { status: 503 });
    }
    const nivelDestino = nivelNaConexao(acessoDestino, conversa.connection_id);

    // Mesma instância: a conversa continua exatamente como está. Destino sem
    // acesso à conexão atual: a conversa passa a usar a instância liberada para
    // ele, mantendo todo o histórico. O vínculo é automático — nunca há escolha
    // manual de API no Bate-papo.
    let dadosCanalDestino: Record<string, any> = {};
    let conexaoAdotada = conversa.connection_id || null;
    if (nivelDestino === 'sem_acesso') {
      const ativas = await db.WhatsappConnection.filter(
        { empresa_id: conversa.empresa_id, provider_type: 'dapi', is_active: true }, '-created_date', 100);
      const permitidas = acessoDestino.irrestrito
        ? ativas
        : ativas.filter((c: any) => acessoDestino.conexoesPermitidas.includes(c.id));
      const padroes = await db.PermissaoWhatsappColaborador.filter(
        { empresa_id: conversa.empresa_id, colaborador_user_id: destino.user_id, ativo: true, responsavel_padrao: true },
        '-updated_date', 20
      ).catch(() => []);
      const padraoIds = new Set((padroes as any[]).map((p) => p.connection_id));
      const conexao = permitidas.find((c: any) => padraoIds.has(c.id)) || permitidas[0] || null;
      if (!conexao) {
        return Response.json({ error: 'O colaborador não tem nenhum canal de WhatsApp liberado' }, { status: 400 });
      }
      dadosCanalDestino = {
        connection_id: conexao.id,
        instancia: conexao.session_id,
        provider: 'dapi',
        tipo_conexao: 'dapi',
        canal_origem: 'dapi',
        locked_provider: true,
      };
      conexaoAdotada = conexao.id;
    }

    const autor = await db.Colaborador.filter({ user_id: user.id }, '-created_date', 5).catch(() => []);
    const autorColaborador = autor.find((c: any) => c.empresa_id === conversa.empresa_id) || autor[0] || null;

    // Acesso pontual: acrescenta o destino e remove o responsável anterior que
    // não possui permissão geral na conexão.
    const pontual = new Set<string>(jsonArray(conversa.acesso_pontual_user_ids_json).map(String));
    pontual.add(String(destino.user_id));
    const responsavelAnteriorUserId = conversa.responsavel_user_id || null;
    if (responsavelAnteriorUserId && responsavelAnteriorUserId !== destino.user_id) {
      const acessoAnterior = await carregarAcessoWhatsapp({ db, user: { id: responsavelAnteriorUserId }, empresaId: conversa.empresa_id });
      if (nivelNaConexao(acessoAnterior, conversa.connection_id) !== 'todas') {
        pontual.delete(String(responsavelAnteriorUserId));
      }
    }

    const registro = {
      autor_id: user.id,
      autor_nome: user.full_name || user.email || '',
      autor_colaborador_id: autorColaborador?.id || null,
      data: new Date().toISOString(),
      motivo: String(motivo || '').slice(0, 300),
      origem_connection_id: conversa.connection_id || null,
      origem_responsavel_id: conversa.responsavel_id || null,
      origem_responsavel_nome: conversa.responsavel_nome || null,
      destino_colaborador_id: destino.id,
      destino_user_id: destino.user_id,
      destino_nome: destino.nome || '',
      destino_connection_id: conexaoAdotada,
    };
    const historico = jsonArray(conversa.transferencias_json);
    historico.push(registro);

    const dadosTransferencia = {
      ia_atendendo: false,
      responsavel_id: destino.id,
      responsavel_nome: destino.nome || '',
      responsavel_user_id: destino.user_id,
      // O dono da conversa acompanha a transferência: sem isso o responsável
      // anterior manteria acesso pela posse (usado na autorização e na RLS).
      usuario_responsavel_id: destino.id,
      usuario_responsavel_nome: destino.nome || '',
      usuario_responsavel_user_id: destino.user_id,
      responsavel_expira_em: new Date(Date.now() + TEMPO_ATENDIMENTO_MS).toISOString(),
      atendimento_transferido_para_id: destino.id,
      status: 'ativa',
      acesso_pontual_user_ids_json: JSON.stringify([...pontual]),
      transferencias_json: JSON.stringify(historico.slice(-100)),
      ...dadosCanalDestino,
    };

    const atualizada = await db.ConversaWhatsapp.update(conversa.id, dadosTransferencia);

    // Aviso imediato ao novo responsável: registro para o popup do CRM e
    // mensagem no WhatsApp pessoal dele. Falha de aviso nunca desfaz a
    // transferência — a conversa já está com o destino.
    let aviso: any = null;
    if (destino.user_id !== user.id) {
      try {
        aviso = await db.AvisoTransferenciaAtendimento.create({
          empresa_id: conversa.empresa_id,
          conversa_id: conversa.id,
          connection_id: conexaoAdotada,
          destino_user_id: destino.user_id,
          destino_colaborador_id: destino.id,
          destino_nome: destino.nome || '',
          cliente_nome: conversa.cliente_nome || '',
          cliente_telefone: conversa.cliente_telefone || '',
          ultima_mensagem: String(conversa.ultima_mensagem || '').slice(0, 200),
          transferido_por_id: user.id,
          transferido_por_nome: registro.autor_nome,
          status: 'pendente',
        });
      } catch (e: any) {
        console.error('Aviso de transferência não registrado:', e?.message || e);
      }

      const telefone = normalizarTelefone(destino.telefone);
      if (aviso && telefone) {
        try {
          const envio: any = await base44.asServiceRole.functions.invoke('whatsappService', {
            connectionId: conexaoAdotada,
            action: 'sendText',
            phoneNumber: telefone,
            text: montarAvisoTransferencia(conversa, destino, registro.autor_nome),
          });
          if (envio?.data?.success === false) throw new Error(envio?.data?.error || 'Envio recusado pelo servidor');
          if (envio?.data?.data?.success === false) throw new Error(envio?.data?.data?.error || 'Envio recusado pelo provedor');
          await db.AvisoTransferenciaAtendimento.update(aviso.id, {
            whatsapp_enviado_em: new Date().toISOString(),
          }).catch(() => {});
        } catch (e: any) {
          await db.AvisoTransferenciaAtendimento.update(aviso.id, {
            whatsapp_erro: String(e?.message || e).slice(0, 300),
          }).catch(() => {});
        }
      }
    }

    return Response.json({
      success: true,
      aviso_id: aviso?.id || null,
      conversa: { ...dadosTransferencia, id: conversa.id, status: atualizada?.status ?? dadosTransferencia.status },
      responsavel_anterior: conversa.responsavel_nome || null,
      conexao_preservada: conversa.connection_id || null,
      conexao_destino: conexaoAdotada,
      nivel_destino: nivelDestino,
    });
  } catch (error: any) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}