import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarAcessoWhatsapp, podeAcessarConversa } from '../../shared/acessoWhatsappShared.ts';
import { mensagemHumanaEnviada } from '../../shared/atendimentoAlertaShared.ts';

const tempo = (valor) => {
  const t = valor ? new Date(valor).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

const iso = (t) => new Date(t).toISOString();

// Contagens por conversa em paralelo, com limite para não saturar o banco.
const CONCORRENCIA = 20;
// Janela curta de saída, só para saber qual foi a última resposta de cada
// conversa. Nada de varrer o histórico inteiro.
const MENSAGENS_POR_CONVERSA = 6;
const JANELA_MAXIMA = 2000;
const LIMITE_BADGE = 600;

/**
 * Resposta que realmente encerra a espera do cliente.
 * Mensagem automática, de IA, técnica ou disparo de campanha/template não
 * contam como resposta humana, mesmo quando gravadas em nome de um usuário.
 */
function respostaHumana(mensagem) {
  if (!mensagemHumanaEnviada(mensagem)) return false;
  const texto = String(mensagem.texto || '').trim();
  if (texto.startsWith('{"__template"')) return false;
  return true;
}

/** Linhas de aggregate ({ conversa_id, count }) viram Map conversa_id -> número. */
function mapaContagem(linhas) {
  const mapa = new Map();
  for (const linha of linhas || []) {
    if (!linha?.conversa_id) continue;
    const valor = Number(linha.count);
    mapa.set(linha.conversa_id, Number.isFinite(valor) ? valor : 0);
  }
  return mapa;
}

/**
 * Conta os dois estados de um lote de conversas, por conversa:
 *
 * - `nao_visualizadas`: mensagens do cliente posteriores à última visualização
 *   DESTE usuário no CRM (LeituraConversaWhatsapp).
 * - `pendente_resposta`: 1 quando o cliente está aguardando resposta humana
 *   (o relógio laranja não mostra quantidade), 0 quando já foi respondido.
 *
 * Como o cálculo é feito:
 * - conversa sem leitura gravada  -> todas as recebidas estão por visualizar
 *   (uma contagem agrupada, sem janela de mensagens);
 * - conversa já visualizada e sem novidade -> zero, sem consultar mensagens;
 * - conversa com novidade -> contagem indexada por conversa.
 *
 * Nunca devolve zero por falha: o que não pôde ser calculado fica fora do mapa
 * e vai para `incompletos`, então o cliente preserva o valor anterior.
 */
async function contarLote(db, { empresaId, conversas, usuarioId, exato = true }) {
  const resultado = { nao_visualizadas: {}, pendente_resposta: {}, incompletos: [] };
  conversas = conversas.filter(conversa => {
    if (conversa.status !== 'encerrada') return true;
    resultado.nao_visualizadas[conversa.id] = 0;
    resultado.pendente_resposta[conversa.id] = 0;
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


  // 2) Janela curta de mensagens de saída: última resposta humana e última saída.
  // Somente conversas cuja última mensagem saiu pelo CRM precisam dessa janela —
  // restringir a consulta corta o tempo da rodada sem mudar o resultado.
  const precisamSaida = conversas
    .filter((c) => c.ultimo_remetente === 'vendedor')
    .map((c) => c.id);
  const limiteJanela = Math.min(JANELA_MAXIMA, Math.max(200, precisamSaida.length * MENSAGENS_POR_CONVERSA));
  let janela = [];
  if (precisamSaida.length) {
    try {
      janela = await db.MensagemWhatsapp.filter(
        {
          empresa_id: empresaId,
          conversa_id: { $in: precisamSaida },
          remetente: 'vendedor',
          status: { $nin: ['erro', 'pendente'] },
          mensagem_tecnica: { $ne: true },
        },
        '-data_envio',
        limiteJanela
      );
    } catch (_) {
      janela = [];
    }
  }

  // A janela vem da mais recente para a mais antiga: a primeira saída de cada
  // conversa é a última mensagem enviada por ela.
  const ultimaSaida = new Map();
  for (const mensagem of janela || []) {
    if (!ultimaSaida.has(mensagem.conversa_id)) ultimaSaida.set(mensagem.conversa_id, mensagem);
  }

  // 3) Conversas sem leitura: todas as recebidas estão por visualizar.
  const filtroCliente = { empresa_id: empresaId, remetente: 'cliente', status: { $ne: 'erro' } };
  const semLeitura = ids.filter((id) => !vistas.has(id));
  let totaisSemLeitura = new Map();
  let totaisOk = true;
  if (semLeitura.length) {
    try {
      const agg = await db.MensagemWhatsapp.aggregate({
        query: { ...filtroCliente, conversa_id: { $in: semLeitura } },
        groupBy: 'conversa_id',
      });
      totaisSemLeitura = mapaContagem(agg.rows);
    } catch (erro) {
      console.error('contarNaoLidasBatePapo: falha no total por conversa', erro?.message || erro);
      totaisOk = false;
    }
  }

  // 4) Conversas com leitura e novidade: contagem indexada por conversa.
  const contagens = new Map();
  if (exato) {
    const paraContar = conversas
      .filter((c) => vistas.has(c.id) && tempo(c.data_ultima_mensagem) > vistas.get(c.id))
      .map((c) => c.id);

    for (let i = 0; i < paraContar.length; i += CONCORRENCIA) {
      const fatia = paraContar.slice(i, i + CONCORRENCIA);
      const respostas = await Promise.all(
        fatia.map((id) =>
          db.MensagemWhatsapp
            .count({ ...filtroCliente, conversa_id: id, data_envio: { $gt: iso(vistas.get(id)) } })
            .then((n) => ({ id, n }))
            .catch(() => ({ id, n: null }))
        )
      );
      // Contagem que falhou fica fora do mapa: a conversa vai para
      // `incompletos` e o cliente preserva o valor anterior.
      for (const r of respostas) {
        if (typeof r.n === 'number') contagens.set(r.id, r.n);
      }
    }
  }

  // 5) Monta os dois estados por conversa.
  for (const conversa of conversas) {
    const id = conversa.id;
    if (!id) continue;
    const encerrada = ['encerrada', 'arquivada'].includes(conversa.status);
    const vista = vistas.get(id) || 0;
    const ultima = tempo(conversa.data_ultima_mensagem);

    // Não visualizadas
    if (!vista) {
      if (totaisOk) resultado.nao_visualizadas[id] = totaisSemLeitura.get(id) || 0;
      else resultado.incompletos.push(id);
    } else if (!(ultima > vista)) {
      resultado.nao_visualizadas[id] = 0;
    } else if (!exato) {
      // Badge do menu: sinaliza a conversa com novidade sem pagar a contagem.
      resultado.nao_visualizadas[id] = 1;
    } else if (contagens.has(id)) {
      resultado.nao_visualizadas[id] = contagens.get(id);
    } else {
      resultado.incompletos.push(id);
    }

    // Pendência de resposta humana: quem falou por último decide.
    if (encerrada) {
      resultado.pendente_resposta[id] = 0;
      continue;
    }
    if (conversa.ultimo_remetente === 'cliente') {
      // Cliente falou por último: existe mensagem sem resposta humana.
      resultado.pendente_resposta[id] = 1;
      continue;
    }
    if (conversa.ultimo_remetente !== 'vendedor') {
      resultado.pendente_resposta[id] = 0;
      continue;
    }
    const saida = ultimaSaida.get(id);
    if (saida) {
      // Campanha, template ou mensagem técnica não respondem o cliente.
      resultado.pendente_resposta[id] = respostaHumana(saida) ? 0 : 1;
      continue;
    }
    if (!resultado.incompletos.includes(id)) resultado.incompletos.push(id);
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
        return Response.json({ nao_visualizadas: {}, pendente_resposta: {}, incompletos: [] });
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
          return Response.json({ nao_visualizadas: {}, pendente_resposta: {}, incompletos: [] });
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
        exato: false,
      });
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