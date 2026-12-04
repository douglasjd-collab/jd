import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import {
  MAX_TENTATIVAS,
  PRODUTO_FINANCIAMENTO,
  conexaoDaEmpresa,
  conversaDoCliente,
  enviarTexto,
  horaDeEnvio,
  montarMensagem,
} from '../../shared/retornoFinanciamentoShared.ts';

// Envia as notificações de retorno já vencidas desta oportunidade.
// Chamado pelo workflow no instante exato do aviso — sem varredura periódica.
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const { oportunidade_id } = await req.json().catch(() => ({}));
    if (!oportunidade_id) return Response.json({ success: false, motivo: 'sem_id', enviados: 0, erros: 0 });

    const o = await base44.asServiceRole.entities.Oportunidade.get(oportunidade_id).catch(() => null);
    if (!o || o.produto !== PRODUTO_FINANCIAMENTO) {
      return Response.json({ success: true, motivo: 'fora_do_funil', enviados: 0, erros: 0 });
    }

    const prazoIso = o.proximo_retorno_em || '';
    const registros = await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento
      .filter({ oportunidade_id }, '-created_date', 100).catch(() => []);

    if (o.status !== 'aberta' || !prazoIso) {
      for (const n of registros) {
        if (n.status !== 'pendente') continue;
        await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(n.id, { status: 'cancelada' });
      }
      return Response.json({ success: true, motivo: 'sem_retorno_valido', enviados: 0, erros: 0 });
    }

    const pendentes = registros.filter((n) => (
      ['pendente', 'erro'].includes(n.status)
      && n.retorno_em === prazoIso
      && Number(n.tentativas || 0) < MAX_TENTATIVAS
    ));

    if (!pendentes.length) return Response.json({ success: true, motivo: 'nada_pendente', enviados: 0, erros: 0 });

    const conexao = await conexaoDaEmpresa(base44, o.empresa_id);
    const linkConversa = await conversaDoCliente(base44, o);
    const agora = Date.now();

    let enviados = 0;
    let erros = 0;
    let adiados = 0;

    for (const n of pendentes) {
      const hora = horaDeEnvio(n.tipo, prazoIso);
      if (Number.isNaN(hora)) continue;
      // Ainda não é a hora deste aviso (ex.: 30 min antes).
      if (hora > agora + 60 * 1000) { adiados++; continue; }

      if (!conexao) {
        erros++;
        await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(n.id, {
          status: 'erro',
          tentativas: Number(n.tentativas || 0) + 1,
          ultimo_erro: 'Sem conexão WhatsApp ativa',
        });
        continue;
      }

      const mensagem = montarMensagem({ oportunidade: o, tipo: n.tipo, linkConversa });

      try {
        await enviarTexto(base44, conexao, n.destinatario_telefone, mensagem);
        await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(n.id, {
          status: 'enviada',
          enviada_em: new Date().toISOString(),
          tentativas: Number(n.tentativas || 0) + 1,
          connection_id: conexao.id,
          mensagem,
          ultimo_erro: '',
        });
        enviados++;
      } catch (e) {
        erros++;
        await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(n.id, {
          status: 'erro',
          tentativas: Number(n.tentativas || 0) + 1,
          ultimo_erro: e.message,
        });
      }
    }

    return Response.json({ success: true, enviados, erros, adiados });
  } catch (error) {
    return Response.json({ success: false, error: error.message, enviados: 0, erros: 0 });
  }
});