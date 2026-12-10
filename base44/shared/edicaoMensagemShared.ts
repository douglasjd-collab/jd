/**
 * Regras compartilhadas da edição de mensagem enviada no Bate-Papo.
 *
 * O WhatsApp só permite editar mensagens enviadas nos últimos 15 minutos, e o
 * provedor só deve ser considerado bem-sucedido quando ele mesmo confirma.
 * Por isso a edição tem dois tempos:
 *
 *  1. O atendente confirma no CRM → o comando vai para o provedor e a mensagem
 *     fica com `edicao_api_status = 'pendente'` (texto original preservado).
 *  2. O provedor confirma (webhook command.result na D-API / resposta síncrona
 *     na Evolution) → só então o texto, o indicador "Editada" e o histórico
 *     são atualizados.
 *
 * Nada aqui inventa endpoint: os caminhos usados são os documentados por cada
 * provedor (D-API: PUT /api/v1/messages/{messageId}; Evolution:
 * POST /chat/updateMessage/{instance}).
 */

export const JANELA_EDICAO_MS = 15 * 60 * 1000;

export const MOTIVO_META = 'A API Oficial do WhatsApp não permite editar mensagens enviadas.';

export const MOTIVO_JANELA = 'O WhatsApp permite editar apenas mensagens enviadas nos últimos 15 minutos.';

/** A chave da D-API é gravada em base64 (UUID). Devolve a chave utilizável. */
export function chaveDapi(conexao) {
  let chave = String(conexao?.api_key_encrypted || '').trim();
  try {
    const decodificada = chave ? atob(chave) : '';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(decodificada.trim())) {
      chave = decodificada.trim();
    }
  } catch (_) {}
  return chave;
}

export function baseUrlDapi(conexao) {
  let base = String(conexao?.base_url || 'https://api.d-api.cloud').trim();
  if (/\/functions\/(receberWebhookDapi|webhookDapi)/i.test(base) || /\/webhook/i.test(base)) {
    base = 'https://api.d-api.cloud';
  }
  return base.replace(/\/$/, '');
}

/** Telefone do destinatário no formato internacional sem "+". */
export function numeroDestino(conversa) {
  let numero = String(conversa?.cliente_telefone || '').replace(/@.*$/, '').replace(/\D/g, '');
  if (numero && !numero.startsWith('55') && numero.length >= 10 && numero.length <= 11) {
    numero = '55' + numero;
  }
  return numero;
}

/** JID usado pela Evolution e pela leitura de mensagens da D-API. */
export function jidDestino(numero) {
  return `${String(numero || '').replace(/\D/g, '')}@s.whatsapp.net`;
}

export function dentroDaJanelaEdicao(dataEnvio, agora = Date.now()) {
  const envio = dataEnvio ? new Date(dataEnvio).getTime() : NaN;
  if (!Number.isFinite(envio)) return false;
  return agora - envio <= JANELA_EDICAO_MS;
}

export function minutosRestantesEdicao(dataEnvio, agora = Date.now()) {
  const envio = dataEnvio ? new Date(dataEnvio).getTime() : NaN;
  if (!Number.isFinite(envio)) return 0;
  return Math.max(0, Math.ceil((JANELA_EDICAO_MS - (agora - envio)) / 60000));
}

/** Provider real da mensagem, com o fallback da conversa. */
export function providerDaMensagem(mensagem, conversa) {
  if (mensagem?.provider) return mensagem.provider;
  if (conversa?.provider) return conversa.provider;
  const canal = conversa?.canal_origem;
  if (canal === 'meta') return 'whatsapp_meta';
  if (canal === 'dapi') return 'dapi';
  if (canal === 'evolution') return 'evolution';
  if (canal === 'instagram') return 'instagram';
  return null;
}

/**
 * Por que esta mensagem não pode ser editada (ou null quando pode).
 * Usado pela função e pelo front, para o menu mostrar o motivo exato.
 */
export function motivoNaoEditavel(mensagem, conversa, agora = Date.now()) {
  if (!mensagem) return 'Mensagem não encontrada.';
  if (mensagem.remetente !== 'vendedor') return 'Só é possível editar mensagens enviadas pelo CRM.';
  if (mensagem.mensagem_tecnica) return 'Mensagem técnica de arquivo não pode ser editada.';
  if ((mensagem.tipo_conteudo || 'texto') !== 'texto') return 'Apenas mensagens de texto podem ser editadas.';
  if (!mensagem.whatsapp_message_id) return 'Mensagem sem identificador no WhatsApp — envie novamente para editar.';
  if (mensagem.status === 'erro') return 'Mensagem com erro de envio não pode ser editada.';
  if (providerDaMensagem(mensagem, conversa) === 'whatsapp_meta') return MOTIVO_META;
  if (!dentroDaJanelaEdicao(mensagem.data_envio, agora)) return MOTIVO_JANELA;
  return null;
}

/**
 * Aplica a edição confirmada pelo provedor. Idempotente: só age quando a
 * mensagem está com edição pendente, então eventos repetidos do webhook não
 * duplicam histórico nem contagem.
 */
export async function aplicarEdicaoConfirmada(db, mensagemId, dados = {}) {
  const mensagem = await db.MensagemWhatsapp.get(mensagemId);
  if (!mensagem) return { aplicado: false, motivo: 'mensagem não encontrada' };
  if (mensagem.edicao_api_status !== 'pendente') {
    return { aplicado: false, motivo: 'edição já resolvida' };
  }

  const textoNovo = String(dados.textoNovo || mensagem.edicao_texto_pendente || '').trim();
  if (!textoNovo) return { aplicado: false, motivo: 'sem texto pendente' };

  const textoAnterior = mensagem.texto || '';
  let historico = [];
  try {
    historico = mensagem.historico_edicoes ? JSON.parse(mensagem.historico_edicoes) : [];
  } catch (_) {
    historico = [];
  }
  historico.push({
    texto: textoAnterior,
    data: new Date().toISOString(),
    editado_por_id: dados.usuarioId || mensagem.editado_por_id || null,
    editado_por_nome: dados.usuarioNome || mensagem.editado_por_nome || null,
    confirmado_pelo_provedor: true,
  });

  await db.MensagemWhatsapp.update(mensagemId, {
    texto: textoNovo,
    texto_anterior: textoAnterior,
    editada: true,
    edicao_count: (mensagem.edicao_count || 0) + 1,
    data_edicao: new Date().toISOString(),
    editado_por_id: dados.usuarioId || mensagem.editado_por_id || null,
    editado_por_nome: dados.usuarioNome || mensagem.editado_por_nome || null,
    historico_edicoes: JSON.stringify(historico),
    edicao_api_status: 'sucesso',
    edicao_api_erro: null,
    edicao_texto_pendente: null,
  });

  // O card da conversa mostra o texto da última mensagem.
  try {
    if (mensagem.conversa_id && textoAnterior && textoAnterior === mensagem.texto) {
      const conversa = await db.ConversaWhatsapp.get(mensagem.conversa_id);
      if (conversa && conversa.ultima_mensagem === textoAnterior) {
        await db.ConversaWhatsapp.update(mensagem.conversa_id, {
          ultima_mensagem: textoNovo.substring(0, 200),
        });
      }
    }
  } catch (_) {}

  return { aplicado: true, texto: textoNovo };
}

/** Registra a recusa do provedor mantendo o texto original intacto. */
export async function registrarFalhaEdicao(db, mensagemId, erro) {
  await db.MensagemWhatsapp.update(mensagemId, {
    edicao_api_status: 'falhou',
    edicao_api_erro: String(erro || 'O provedor recusou a edição').substring(0, 500),
    edicao_texto_pendente: null,
  });
  return { aplicado: false, motivo: erro };
}