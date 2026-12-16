import { novaMensagemDeveReabrir } from './reaberturaConversaShared.ts';

export async function buscarResponsavelDoCelular(db: any, conexao: any) {
  if (!conexao.colaborador_celular_id || !conexao.empresa_id) return null;
  try {
    const [colaborador] = await db.Colaborador.filter({
      id: conexao.colaborador_celular_id,
      empresa_id: conexao.empresa_id,
      status: 'ativo',
    }, 'id', 1);
    return colaborador?.user_id && colaborador.user_id !== 'pending' ? colaborador : null;
  } catch (_) {
    console.warn('[WhatsApp] Não foi possível identificar o responsável do celular nesta mensagem.');
    return null;
  }
}

export function camposAutorDoCelular(colaborador: any) {
  return colaborador ? {
    usuario_id: colaborador.user_id,
    usuario_nome: colaborador.nome,
    atendente_nome: colaborador.nome,
  } : {};
}

export function camposAtendimentoDoCelular(conversa: any, conexao: any, colaborador: any, enviadoEm: string, agora = Date.now()) {
  const enviado = Date.parse(enviadoEm);
  const ultima = Date.parse(conversa.data_ultima_mensagem || '');
  if (!Number.isFinite(enviado) || (Number.isFinite(ultima) && enviado < ultima)) return null;

  const reabrir = novaMensagemDeveReabrir(conversa, enviadoEm);
  const base = reabrir ? { status: 'ativa' } : {};
  if (conversa.atendimento_transferido_para_id || conversa.transferencia_ativa_user_id ||
      String(conversa.whatsapp_id || '').includes('@g.us')) return base;

  const expira = Date.parse(conversa.responsavel_expira_em || '');
  const responsavel_expira_em = expira > agora
    ? conversa.responsavel_expira_em
    : new Date(agora + 24 * 60 * 60 * 1000).toISOString();
  if (!colaborador) return {
    ...base,
    responsavel_id: conversa.responsavel_id || 'whatsapp_celular',
    responsavel_nome: conversa.responsavel_nome || conexao.profile_name || 'Atendente (WhatsApp)',
    responsavel_expira_em,
  };

  return {
    ...base,
    responsavel_id: colaborador.id,
    responsavel_nome: colaborador.nome,
    responsavel_user_id: colaborador.user_id,
    usuario_responsavel_id: colaborador.id,
    usuario_responsavel_nome: colaborador.nome,
    usuario_responsavel_user_id: colaborador.user_id,
    responsavel_expira_em,
  };
}

export async function atualizarAtendimentoDoCelular(db: any, conversa: any, conexao: any, colaborador: any, texto: string, enviadoEm: string) {
  // O webhook pode concorrer com uma transferência ou com o eco de um envio do CRM.
  // Atualizar apenas a versão lida mantém a atribuição decidida pela ação mais recente.
  let atual = conversa;
  for (let tentativa = 0; tentativa < 2 && atual?.connection_id === conexao.id; tentativa++) {
    const campos = camposAtendimentoDoCelular(atual, conexao, colaborador, enviadoEm);
    if (!campos) return;
    const atualizado = await db.ConversaWhatsapp.updateMany({
      id: atual.id,
      empresa_id: conexao.empresa_id,
      connection_id: conexao.id,
      ...(atual.updated_date ? { updated_date: atual.updated_date } : {}),
    }, { $set: {
      ...campos,
      ultima_mensagem: texto.substring(0, 200),
      data_ultima_mensagem: enviadoEm,
      ultimo_remetente: 'vendedor',
    } });
    if (Number(atualizado?.updated ?? atualizado?.modified_count ?? atualizado?.n ?? 0) === 1) return;
    atual = await db.ConversaWhatsapp.get(conversa.id);
  }
}

