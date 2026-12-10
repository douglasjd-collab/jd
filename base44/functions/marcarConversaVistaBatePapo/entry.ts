import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarConversaAutorizada } from '../../shared/acessoWhatsappShared.ts';

const tempo = (valor) => {
  const t = valor ? new Date(valor).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

// Grava a leitura do usuário no CRM (watermark) e devolve o contador
// autoritativo da conversa alvo, para o badge verde cair na hora — sem
// depender de uma nova rodada de contagem em lote.
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user?.id) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const { conversa_id, mensagem_id } = await req.json();
    if (!conversa_id || !mensagem_id) {
      return Response.json({ error: 'conversa_id e mensagem_id são obrigatórios' }, { status: 400 });
    }

    const autorizado = await carregarConversaAutorizada({ base44, user, conversaId: conversa_id });
    if ('erro' in autorizado) return Response.json({ error: autorizado.erro }, { status: autorizado.status });

    const db = base44.asServiceRole.entities;
    const mensagem = await db.MensagemWhatsapp.get(mensagem_id).catch(() => null);
    if (!mensagem || mensagem.conversa_id !== conversa_id || mensagem.remetente !== 'cliente') {
      return Response.json({ error: 'Mensagem recebida inválida' }, { status: 400 });
    }

    // Watermark é o instante da mensagem recebida efetivamente visualizada.
    const referencia = mensagem.data_envio || mensagem.created_date;
    if (!referencia) return Response.json({ error: 'Mensagem sem data de envio' }, { status: 400 });

    const empresaId = autorizado.conversa.empresa_id;
    const chave = { empresa_id: empresaId, usuario_id: user.id, conversa_id };
    const registros = await db.LeituraConversaWhatsapp.filter(chave, '-vista_ate', 1);

    let vistaAte = referencia;
    if (!registros.length) {
      await db.LeituraConversaWhatsapp.create({ ...chave, vista_ate: referencia });
    } else if (tempo(registros[0].vista_ate) < tempo(referencia)) {
      await db.LeituraConversaWhatsapp.update(registros[0].id, { vista_ate: referencia });
    } else {
      // Nunca retrocede a leitura já gravada.
      vistaAte = registros[0].vista_ate;
    }

    // Contador autoritativo da conversa alvo (mesma regra da contagem em lote).
    let naoVisualizadas;
    try {
      const filtro = {
        empresa_id: empresaId,
        conversa_id,
        remetente: 'cliente',
        status: { $ne: 'erro' },
        data_envio: { $gt: vistaAte },
      };
      const posteriores = await db.MensagemWhatsapp.filter(filtro, 'data_envio', 100, ['id']);
      naoVisualizadas = posteriores.length < 100
        ? posteriores.length
        : await db.MensagemWhatsapp.count(filtro);
    } catch (_) {
      // Sem contagem confiável o cliente preserva o valor anterior.
      naoVisualizadas = undefined;
    }

    return Response.json({ ok: true, conversa_id, vista_ate: vistaAte, nao_visualizadas: naoVisualizadas });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});