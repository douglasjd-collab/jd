import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import {
  JANELA_EDICAO_MS,
  MOTIVO_META,
  MOTIVO_JANELA,
  chaveDapi,
  baseUrlDapi,
  numeroDestino,
  jidDestino,
  dentroDaJanelaEdicao,
  providerDaMensagem,
  motivoNaoEditavel,
  aplicarEdicaoConfirmada,
} from '../../shared/edicaoMensagemShared.ts';

/**
 * editarMensagemWhatsapp
 *
 * Edita uma mensagem de texto já enviada, usando o identificador original do
 * provedor (whatsapp_message_id), a conexão original da conversa e o
 * destinatário original.
 *
 * Regra: o CRM só mostra o texto novo e o indicador "Editada" depois que o
 * provedor confirma. Por isso:
 *  - D-API devolve um commandId e confirma pelo webhook `command.result`
 *    (a resposta HTTP é apenas o aceite do comando).
 *  - Evolution confirma na própria resposta do POST /chat/updateMessage.
 *  - API Oficial Meta não edita: recusa com motivo, sem tocar no CRM.
 *
 * Payload: { mensagem_id, novo_texto }
 */
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) {
      return Response.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }

    const payload = await req.json().catch(() => ({}));
    const { mensagem_id } = payload;
    const novoTexto = String(payload.novo_texto || '').trim();

    if (!mensagem_id) {
      return Response.json({ success: false, error: 'mensagem_id é obrigatório' }, { status: 400 });
    }
    if (!novoTexto) {
      return Response.json({ success: false, error: 'O texto não pode ficar vazio' }, { status: 400 });
    }

    const db = base44.asServiceRole.entities;
    const mensagem = await db.MensagemWhatsapp.get(mensagem_id);
    if (!mensagem) {
      return Response.json({ success: false, error: 'Mensagem não encontrada' }, { status: 404 });
    }

    // Permissão: a conversa é lida com o cliente do próprio usuário, então a
    // regra de acesso ao WhatsApp (conexão / responsável / transferência) vale.
    let conversa = null;
    try {
      conversa = await base44.entities.ConversaWhatsapp.get(mensagem.conversa_id);
    } catch (_) {
      conversa = null;
    }
    if (!conversa) {
      return Response.json(
        { success: false, error: 'Você não tem acesso a esta conversa.' },
        { status: 403 }
      );
    }

    const bloqueio = motivoNaoEditavel(mensagem, conversa);
    if (bloqueio) {
      const status = bloqueio === MOTIVO_JANELA || bloqueio === MOTIVO_META ? 400 : 400;
      return Response.json({ success: false, error: bloqueio, motivo: bloqueio }, { status });
    }

    if ((mensagem.texto || '') === novoTexto) {
      return Response.json({ success: true, unchanged: true, message: 'Texto não alterado', message_id: mensagem.id });
    }

    if (mensagem.edicao_api_status === 'pendente') {
      return Response.json(
        { success: false, error: 'Já existe uma edição aguardando confirmação do WhatsApp para esta mensagem.' },
        { status: 409 }
      );
    }

    let nomeAtendente = user.full_name || user.email || 'Atendente';
    try {
      const colabs = await db.Colaborador.filter({ user_id: user.id }, '-created_date', 1);
      if (colabs?.length > 0) nomeAtendente = colabs[0].nome || colabs[0].nome_completo || nomeAtendente;
    } catch (_) {}

    const provider = providerDaMensagem(mensagem, conversa);
    const numero = numeroDestino(conversa);
    const whatsappId = mensagem.whatsapp_message_id;

    if (!numero) {
      return Response.json({ success: false, error: 'Conversa sem telefone de destino válido.' }, { status: 400 });
    }

    // ─── D-API ────────────────────────────────────────────────────────────────
    if (provider === 'dapi') {
      let conexao = null;
      if (conversa.connection_id) {
        try {
          const encontrada = await db.WhatsappConnection.get(conversa.connection_id);
          if (encontrada?.provider_type === 'dapi' && encontrada.is_active) conexao = encontrada;
        } catch (_) {}
      }
      if (!conexao && conversa.instancia) {
        try {
          const porInstancia = await db.WhatsappConnection.filter(
            { empresa_id: mensagem.empresa_id, provider_type: 'dapi', session_id: conversa.instancia },
            '-created_date',
            1
          );
          conexao = porInstancia?.[0] || null;
        } catch (_) {}
      }
      if (!conexao) {
        return Response.json(
          { success: false, error: 'A conexão que enviou esta mensagem não está mais ativa. Reconecte o número para editar.' },
          { status: 409 }
        );
      }

      const endpoint = `${baseUrlDapi(conexao)}/api/v1/messages/${encodeURIComponent(whatsappId)}`;
      let resposta;
      try {
        resposta = await fetch(endpoint, {
          method: 'PUT',
          headers: { Authorization: chaveDapi(conexao), 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: conexao.session_id, to: numero, text: novoTexto }),
          signal: AbortSignal.timeout(20000),
        });
      } catch (e) {
        return Response.json(
          { success: false, error: `Falha de conexão com a D-API: ${e?.message || 'erro desconhecido'}` },
          { status: 502 }
        );
      }

      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok || corpo?.success !== true) {
        const detalhe = corpo?.error || corpo?.message || `HTTP ${resposta.status}`;
        await db.MensagemWhatsapp.update(mensagem_id, {
          edicao_api_status: 'falhou',
          edicao_api_erro: String(detalhe).substring(0, 500),
        });
        return Response.json(
          { success: false, error: `O WhatsApp recusou a edição: ${detalhe}` },
          { status: 502 }
        );
      }

      // Aceite do comando: o texto só muda quando o provedor confirmar.
      await db.MensagemWhatsapp.update(mensagem_id, {
        edicao_api_status: 'pendente',
        edicao_api_erro: null,
        edicao_command_id: corpo.commandId || null,
        edicao_texto_pendente: novoTexto,
        edicao_solicitada_em: new Date().toISOString(),
        editado_por_id: user.id,
        editado_por_nome: nomeAtendente,
      });

      return Response.json({
        success: true,
        pendente: true,
        message_id: mensagem_id,
        command_id: corpo.commandId || null,
        texto_anterior: mensagem.texto || '',
        message: 'Edição enviada ao WhatsApp. O texto será atualizado no CRM assim que o aparelho confirmar.',
      });
    }

    // ─── Evolution ────────────────────────────────────────────────────────────
    if (provider === 'evolution') {
      let empresa = null;
      try { empresa = await db.Empresa.get(mensagem.empresa_id); } catch (_) {}
      const apiKey = empresa?.evolution_api_key || Deno.env.get('EVOLUTION_API_KEY');
      const apiUrl = empresa?.evolution_url || Deno.env.get('EVOLUTION_API_URL');
      const instancia = conversa.instancia || empresa?.evolution_instance_name || Deno.env.get('EVOLUTION_INSTANCE_NAME');
      if (!apiKey || !apiUrl || !instancia) {
        return Response.json(
          { success: false, error: 'Instância Evolution sem credenciais configuradas para editar.' },
          { status: 409 }
        );
      }

      const endpoint = `${String(apiUrl).replace(/\/$/, '')}/chat/updateMessage/${encodeURIComponent(instancia)}`;
      let resposta;
      try {
        resposta = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: apiKey },
          body: JSON.stringify({
            number: numero,
            text: novoTexto,
            key: { remoteJid: jidDestino(numero), id: whatsappId, fromMe: true },
          }),
          signal: AbortSignal.timeout(20000),
        });
      } catch (e) {
        return Response.json(
          { success: false, error: `Falha de conexão com a Evolution: ${e?.message || 'erro desconhecido'}` },
          { status: 502 }
        );
      }

      const corpo = await resposta.json().catch(() => ({}));
      if (!resposta.ok || !(corpo?.key?.id || corpo?.status || corpo?.messageId)) {
        const detalhe = corpo?.message || corpo?.error || `HTTP ${resposta.status}`;
        await db.MensagemWhatsapp.update(mensagem_id, {
          edicao_api_status: 'falhou',
          edicao_api_erro: String(detalhe).substring(0, 500),
        });
        return Response.json(
          { success: false, error: `O WhatsApp recusou a edição: ${detalhe}` },
          { status: 502 }
        );
      }

      // A Evolution devolve a mensagem já editada: confirmação real na resposta.
      await db.MensagemWhatsapp.update(mensagem_id, {
        edicao_api_status: 'pendente',
        edicao_api_erro: null,
        edicao_texto_pendente: novoTexto,
        edicao_solicitada_em: new Date().toISOString(),
        editado_por_id: user.id,
        editado_por_nome: nomeAtendente,
      });
      const resultado = await aplicarEdicaoConfirmada(db, mensagem_id, {
        textoNovo: novoTexto,
        usuarioId: user.id,
        usuarioNome: nomeAtendente,
      });
      if (!resultado.aplicado) {
        return Response.json(
          { success: false, error: 'A Evolution respondeu, mas a edição não pôde ser aplicada.' },
          { status: 502 }
        );
      }

      return Response.json({
        success: true,
        message_id: mensagem_id,
        novo_texto: novoTexto,
        texto_anterior: mensagem.texto || '',
        api_status: 'sucesso',
        message: 'Mensagem editada no WhatsApp e no CRM.',
      });
    }

    // ─── API Oficial Meta e demais ────────────────────────────────────────────
    return Response.json(
      {
        success: false,
        error: provider === 'whatsapp_meta'
          ? MOTIVO_META
          : 'Este canal não permite editar mensagens enviadas.',
      },
      { status: 400 }
    );
  } catch (error) {
    console.error('❌ Erro ao editar mensagem:', error);
    return Response.json({ success: false, error: error.message }, { status: 500 });
  }
});