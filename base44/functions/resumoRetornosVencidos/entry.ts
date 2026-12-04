import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import {
  PRODUTO_FINANCIAMENTO,
  TIPO_RESUMO,
  conexaoDaEmpresa,
  destinatariosDaOportunidade,
  enviarTexto,
  formatarDataHora,
  montarResumoVencidos,
  partesBrasilia,
} from '../../shared/retornoFinanciamentoShared.ts';

// Resumo dos retornos vencidos (08h, 10h, 13h e 16h de Brasília).
// Cada retorno individual já é avisado pelo agendamento da própria oportunidade.
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const agora = new Date();
    const { data: dataBrasilia, hora } = partesBrasilia(agora);

    const oportunidades = (await base44.asServiceRole.entities.Oportunidade.filter(
      { produto: PRODUTO_FINANCIAMENTO, status: 'aberta' }, '-created_date', 2000
    )).filter((o) => o.proximo_retorno_em && new Date(o.proximo_retorno_em).getTime() < agora.getTime());

    if (!oportunidades.length) return Response.json({ success: true, vencidos: 0, resumos: 0 });

    const porDestinatario = new Map();
    for (const o of oportunidades) {
      for (const destinatario of await destinatariosDaOportunidade(base44, o)) {
        const atual = porDestinatario.get(destinatario.id) || { destinatario, itens: [], empresaId: o.empresa_id };
        if (!atual.itens.some((i) => i.id === o.id)) atual.itens.push(o);
        porDestinatario.set(destinatario.id, atual);
      }
    }

    const dataHora = formatarDataHora(agora.toISOString());
    let resumos = 0;
    let erros = 0;

    for (const { destinatario, itens, empresaId } of porDestinatario.values()) {
      const chave = `${TIPO_RESUMO}:${dataBrasilia}:${hora}:${destinatario.id}`;
      const existente = (await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.filter(
        { chave }, '-created_date', 1
      ).catch(() => []))[0];
      if (existente?.status === 'enviada') continue;

      const conexao = await conexaoDaEmpresa(base44, empresaId);
      if (!conexao) { erros++; continue; }

      const mensagem = montarResumoVencidos(itens, dataHora);

      const registro = existente || await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.create({
        empresa_id: empresaId,
        tipo: TIPO_RESUMO,
        chave,
        status: 'pendente',
        tentativas: 0,
        destinatario_id: destinatario.id,
        destinatario_nome: destinatario.nome,
        destinatario_telefone: destinatario.telefone,
        connection_id: conexao.id,
        mensagem,
      });

      try {
        await enviarTexto(base44, conexao, destinatario.telefone, mensagem);
        await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(registro.id, {
          status: 'enviada',
          enviada_em: new Date().toISOString(),
          tentativas: Number(registro.tentativas || 0) + 1,
          mensagem,
          ultimo_erro: '',
        });
        resumos++;
      } catch (e) {
        erros++;
        await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(registro.id, {
          status: 'erro',
          tentativas: Number(registro.tentativas || 0) + 1,
          ultimo_erro: e.message,
        });
      }
    }

    return Response.json({ success: true, vencidos: oportunidades.length, resumos, erros });
  } catch (error) {
    return Response.json({ success: false, error: error.message });
  }
});