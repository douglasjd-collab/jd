import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarAcessoWhatsapp, podeAcessarConversa } from '../../shared/acessoWhatsappShared.ts';
import { ciclosDasConversas } from '../../shared/atendimentoAlertaShared.ts';

const tempo = (valor) => {
  const t = valor ? new Date(valor).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

const LIMITE_BADGE = 600;

async function contarLote(db, { empresaId, conversas, usuarioId }) {
  const resultado = { nao_visualizadas: {}, pendente_resposta: {}, referencias: {}, incompletos: [] };
  conversas = conversas.filter(conversa => {
    if (conversa.status !== 'encerrada') return true;
    resultado.nao_visualizadas[conversa.id] = 0;
    resultado.pendente_resposta[conversa.id] = 0;
    resultado.referencias[conversa.id] = { data: conversa.data_ultima_mensagem, remetente: conversa.ultimo_remetente };
    return false;
  });
  const ids = conversas.map((c) => c.id).filter(Boolean);
  if (!ids.length) return resultado;

  // 1) Leituras deste usuário (fonte da verdade de "visualizado no CRM").
  let leituras = [];
  try {
    leituras = await db.LeituraConversaWhatsapp.filter(
      { empresa_id: empresaId, usuario_id: usuarioId, conversa_id: { $in: ids } },
      '-vista_ate',
      3000
    );
  } catch (_) {
    resultado.incompletos.push(...ids);
    return resultado;
  }
  const vistas = new Map();
  for (const registro of leituras || []) {
    const t = tempo(registro.vista_ate);
    if (t > (vistas.get(registro.conversa_id) || 0)) vistas.set(registro.conversa_id, t);
  }


  const ciclos = await ciclosDasConversas(db, empresaId, ids, vistas, new Map(conversas.map(c => [c.id, c.resolucao_ligacao_ate])));
  for (const conversa of conversas) {
    const ciclo = ciclos.get(conversa.id);
    if (!ciclo) { resultado.incompletos.push(conversa.id); continue; }
    resultado.nao_visualizadas[conversa.id] = ciclo.naoVistas;
    resultado.referencias[conversa.id] = {
      data: conversa.data_ultima_mensagem, remetente: conversa.ultimo_remetente,
      ultima_cliente: ciclo.ultima_mensagem_cliente_em,
      ultima_evento: ciclo.ultima_evento_em,
      ultima_humana: ciclo.ultima_resposta_humana_em,
      vista_ate: vistas.get(conversa.id) ? new Date(vistas.get(conversa.id)).toISOString() : null,
      resolucao_ate: ciclo.resolucao_ligacao_ate,
    };
    resultado.pendente_resposta[conversa.id] = conversa.status === 'ativa' && ciclo.aguardando_desde ? 1 : 0;
  }
  return resultado;
}

// Contador do Bate-Papo: badge numérico de não visualizadas por usuário e
// pendência de resposta humana, mantidos separados.
//
// O alerta acompanha o que o ATENDENTE ainda precisa fazer no CRM — nunca o que
// o aparelho ou o provedor marcaram como lido. Ler no celular, responder pelo
// celular ou um disparo automático não apagam o badge de não visualizadas; ele
// só sai quando o atendente abre a conversa no CRM (marcarConversaVistaBatePapo).
Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const { empresa_id, conversa_ids } = await req.json();
    if (!empresa_id) return Response.json({ error: 'empresa_id required' }, { status: 400 });

    const isGlobal = ['super_admin', 'master'].includes(user.perfil || '');
    const empresaUsuario = user.empresa_id || user.data?.empresa_id || null;
    if (!isGlobal && empresaUsuario && empresaUsuario !== empresa_id) {
      return Response.json({ error: 'Sem permissão para esta empresa' }, { status: 403 });
    }

    const db = base44.asServiceRole.entities;
    const acesso = await carregarAcessoWhatsapp({ db, user, empresaId: empresa_id });
    // Falha de permissão não é zero: o cliente preserva o alerta anterior.
    if (acesso.erroLeitura) {
      return Response.json({ error: 'Não foi possível validar as permissões' }, { status: 503 });
    }

    if (Array.isArray(conversa_ids)) {
      const solicitadas = [...new Set(conversa_ids.filter((id) => typeof id === 'string'))].slice(0, 500);
      if (!solicitadas.length) {
        return Response.json({ nao_visualizadas: {}, pendente_resposta: {}, referencias: {}, incompletos: [] });
      }
      // UMA passada para o lote inteiro. Repetir leituras/janela/agregado a cada
      // 80 conversas multiplicava o custo: a rodada passava de 20s, chamadas se
      // sobrepunham e o backend recusava (503). Falha aqui devolve tudo como
      // incompleto e o cliente preserva os valores que já tinha.
      try {
        const candidatas = await db.ConversaWhatsapp.filter(
          { empresa_id, id: { $in: solicitadas } },
          '-data_ultima_mensagem',
          solicitadas.length
        );
        const conversas = candidatas.filter((c) => podeAcessarConversa(acesso, c));
        if (!conversas.length) {
          return Response.json({ nao_visualizadas: {}, pendente_resposta: {}, referencias: {}, incompletos: [] });
        }
        const parcial = await contarLote(db, { empresaId: empresa_id, conversas, usuarioId: user.id });
        return Response.json(parcial);
      } catch (erro) {
        console.error('contarNaoLidasBatePapo: falha na contagem', erro?.message || erro);
        return Response.json({ nao_visualizadas: {}, pendente_resposta: {}, incompletos: solicitadas });
      }
    }

    const filtroConversas = { empresa_id, status: 'ativa' };
    if (!acesso.irrestrito) {
      if (!acesso.conexoesPermitidas.length) return Response.json({ total: 0 });
      filtroConversas.connection_id = { $in: acesso.conexoesPermitidas };
    }

    const conversas = await db.ConversaWhatsapp.filter(filtroConversas, '-data_ultima_mensagem', LIMITE_BADGE);

    const ehGrupo = (c) =>
      String(c.cliente_telefone || '').includes('@g.us') ||
      String(c.whatsapp_id || '').includes('@g.us') ||
      String(c.cliente_telefone || '').includes('@broadcast') ||
      String(c.whatsapp_id || '').includes('@broadcast');

    const validas = conversas.filter((c) => {
      if (ehGrupo(c) || c.bloqueado === true || c.bloqueado === 'true') return false;
      if (!acesso.irrestrito && !podeAcessarConversa(acesso, c)) return false;
      return true;
    });

    if (!validas.length) return Response.json({ total: 0 });

    // Badge do menu: mensagens não visualizadas contam por quantidade; quem já
    // foi visualizado mas segue sem resposta pesa 1 (o relógio da conversa).
    // Aqui a contagem exata por conversa é dispensada para o badge responder
    // rápido — a tela do Bate-Papo devolve os números exatos.
    // Uma única passada também no badge do menu: repetir o agregado a cada lote
    // consumia o limite de agregados da empresa e derrubava a contagem.
    let total = 0;
    try {
      const parcial = await contarLote(db, {
        empresaId: empresa_id,
        conversas: validas,
        usuarioId: user.id,

      });
      if (parcial.incompletos.length) throw new Error('Leituras indisponíveis');
      for (const id of Object.keys(parcial.nao_visualizadas)) {
        const naoVistas = parcial.nao_visualizadas[id] || 0;
        total += naoVistas > 0 ? naoVistas : ((parcial.pendente_resposta[id] || 0) > 0 ? 1 : 0);
      }
    } catch (erro) {
      console.error('contarNaoLidasBatePapo: falha no badge', erro?.message || erro);
      // Sem contagem confiável o menu preserva o número anterior.
      return Response.json({ error: 'Não foi possível contar agora' }, { status: 503 });
    }
    return Response.json({ total });
  } catch (error) {
    console.error('contarNaoLidasBatePapo:', error?.message || error);
    return Response.json({ error: error.message }, { status: 500 });
  }
});