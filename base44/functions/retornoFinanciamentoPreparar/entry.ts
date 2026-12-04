import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import {
  MAX_TENTATIVAS,
  PRODUTO_FINANCIAMENTO,
  TOLERANCIA_MS,
  chaveNotificacao,
  destinatariosDaOportunidade,
  horaDeEnvio,
  tiposDaOportunidade,
} from '../../shared/retornoFinanciamentoShared.ts';

// Agenda (ou reagenda) as notificações de retorno desta oportunidade e informa
// ao workflow quantos segundos faltam até o próximo aviso. Não há varredura periódica:
// o workflow dorme até o horário exato e então chama retornoFinanciamentoEnviar.
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const { oportunidade_id } = await req.json().catch(() => ({}));
    if (!oportunidade_id) return Response.json({ aguardar: false, motivo: 'sem_id' });

    const o = await base44.asServiceRole.entities.Oportunidade.get(oportunidade_id).catch(() => null);
    if (!o || o.produto !== PRODUTO_FINANCIAMENTO) {
      return Response.json({ aguardar: false, motivo: 'fora_do_funil' });
    }

    const prazoIso = o.proximo_retorno_em || '';
    const prazoMs = new Date(prazoIso).getTime();
    const valido = o.status === 'aberta' && !!prazoIso && !Number.isNaN(prazoMs);

    const registros = await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento
      .filter({ oportunidade_id }, '-created_date', 100).catch(() => []);

    // Prazo alterado ou oportunidade encerrada: o que estava pendente deixa de valer.
    for (const n of registros) {
      if (!['pendente', 'erro'].includes(n.status)) continue;
      if (valido && n.retorno_em === prazoIso) continue;
      await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(n.id, { status: 'cancelada' });
    }
    if (!valido) return Response.json({ aguardar: false, motivo: 'sem_retorno_valido' });

    const porChave = new Map();
    registros.filter((n) => n.retorno_em === prazoIso).forEach((n) => porChave.set(n.chave, n));

    const destinatarios = await destinatariosDaOportunidade(base44, o);
    if (!destinatarios.length) return Response.json({ aguardar: false, motivo: 'sem_destinatario' });

    const agora = Date.now();
    const candidatos = [];

    for (const tipo of tiposDaOportunidade(o)) {
      const hora = horaDeEnvio(tipo, prazoIso);
      if (Number.isNaN(hora)) continue;

      for (const d of destinatarios) {
        const chave = chaveNotificacao(tipo, o, d.id);
        let registro = porChave.get(chave);

        if (!registro) {
          registro = await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.create({
            empresa_id: o.empresa_id,
            oportunidade_id: o.id,
            destinatario_id: d.id,
            destinatario_nome: d.nome,
            destinatario_telefone: d.telefone,
            tipo,
            chave,
            retorno_em: prazoIso,
            status: 'pendente',
            tentativas: 0,
          });
        }

        if (registro.status === 'enviada' || registro.status === 'cancelada') continue;
        if (registro.status === 'erro' && Number(registro.tentativas || 0) >= MAX_TENTATIVAS) continue;

        // Aviso cuja hora passou há muito tempo não deve mais ser enviado.
        if (hora < agora - TOLERANCIA_MS) {
          await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(registro.id, { status: 'cancelada' });
          continue;
        }

        candidatos.push({ tipo, hora });
      }
    }

    if (!candidatos.length) return Response.json({ aguardar: false, motivo: 'nada_pendente' });

    candidatos.sort((a, b) => a.hora - b.hora);
    const alvo = candidatos[0];

    return Response.json({
      aguardar: true,
      segundos: Math.max(1, Math.ceil((alvo.hora - agora) / 1000)),
      tipo: alvo.tipo,
      alvo_iso: new Date(alvo.hora).toISOString(),
      prazo: prazoIso,
      destinatarios: destinatarios.length,
    });
  } catch (error) {
    return Response.json({ aguardar: false, motivo: 'erro', erro: error.message });
  }
});