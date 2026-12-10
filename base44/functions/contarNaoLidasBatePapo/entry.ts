import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarAcessoWhatsapp, podeAcessarConversa } from '../../shared/acessoWhatsappShared.ts';
import { mensagemHumanaEnviada } from '../../shared/atendimentoAlertaShared.ts';

const tempo = (valor) => {
  const t = valor ? new Date(valor).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

const LIMITE_PAGINA = 3000;
const MAX_PAGINAS = 3;

/**
 * Busca as mensagens de um filtro paginando por data_envio.
 * Devolve `completo: false` quando a janela ainda ficou truncada — nesse caso
 * ausência de mensagem NÃO significa conversa sem pendência.
 */
async function buscarMensagensCompletas(db, filtroBase) {
  const porId = new Map();
  let cursor = null;
  for (let pagina = 0; pagina < MAX_PAGINAS; pagina += 1) {
    const filtro = cursor ? { ...filtroBase, data_envio: { $lt: cursor } } : filtroBase;
    const lote = await db.MensagemWhatsapp.filter(filtro, '-data_envio', LIMITE_PAGINA);
    for (const mensagem of lote) porId.set(mensagem.id, mensagem);
    if (lote.length < LIMITE_PAGINA) return { mensagens: [...porId.values()], completo: true };
    const ultima = lote[lote.length - 1]?.data_envio;
    if (!ultima || ultima === cursor) break;
    cursor = ultima;
  }
  return { mensagens: [...porId.values()], completo: false };
}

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

/**
 * Dois estados independentes por conversa:
 *
 * - `nao_visualizadas`: quantidade real de mensagens do cliente posteriores à
 *   última visualização DESTE usuário no CRM (LeituraConversaWhatsapp).
 * - `pendente_resposta`: quantidade de mensagens do cliente posteriores à
 *   última resposta humana. Só vale para conversa não encerrada/arquivada.
 *
 * Uma conversa só entra no mapa quando o dado pôde ser calculado por completo:
 * janela truncada devolve a conversa em `incompletos` e o consumidor preserva
 * o valor anterior em vez de apagar o alerta.
 */
function contarEstados(conversas, recebidas, respostas, leituras, completude = {}) {
  const recebidasCompletas = completude.recebidas !== false;
  const respostasCompletas = completude.respostas !== false;

  const vistas = new Map();
  for (const registro of leituras || []) {
    const t = tempo(registro.vista_ate);
    if (t > (vistas.get(registro.conversa_id) || 0)) vistas.set(registro.conversa_id, t);
  }

  const ultimaHumana = new Map();
  for (const mensagem of respostas || []) {
    if (!respostaHumana(mensagem)) continue;
    const t = tempo(mensagem.data_envio);
    if (t > (ultimaHumana.get(mensagem.conversa_id) || 0)) ultimaHumana.set(mensagem.conversa_id, t);
  }

  const doCliente = new Map();
  for (const mensagem of recebidas || []) {
    if (mensagem.status === 'erro') continue;
    const atual = doCliente.get(mensagem.conversa_id) || { naoVistas: 0, pendentes: 0 };
    const t = tempo(mensagem.data_envio);
    if (t > (vistas.get(mensagem.conversa_id) || 0)) atual.naoVistas += 1;
    if (t > (ultimaHumana.get(mensagem.conversa_id) || 0)) atual.pendentes += 1;
    doCliente.set(mensagem.conversa_id, atual);
  }

  const nao_visualizadas = {};
  const pendente_resposta = {};
  const incompletos = [];

  for (const conversa of conversas) {
    const dados = doCliente.get(conversa.id);
    const encerrada = ['encerrada', 'arquivada'].includes(conversa.status);

    if (recebidasCompletas) {
      nao_visualizadas[conversa.id] = dados ? dados.naoVistas : 0;
    } else {
      incompletos.push(conversa.id);
    }

    if (recebidasCompletas && respostasCompletas) {
      pendente_resposta[conversa.id] = !encerrada && dados && dados.pendentes > 0 ? dados.pendentes : 0;
    } else if (!incompletos.includes(conversa.id)) {
      incompletos.push(conversa.id);
    }
  }

  return { nao_visualizadas, pendente_resposta, incompletos };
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
    // Falha fechada: sem permissões validadas nada é contado.
    if (acesso.erroLeitura) return Response.json({ total: 0 });

    if (Array.isArray(conversa_ids)) {
      const solicitadas = [...new Set(conversa_ids.filter(id => typeof id === 'string'))].slice(0, 500);
      if (!solicitadas.length) {
        return Response.json({ nao_visualizadas: {}, pendente_resposta: {}, incompletos: [] });
      }
      const nao_visualizadas = {};
      const pendente_resposta = {};
      const incompletos = [];
      // Lotes de 200 conversas: um lote de 500 truncava a janela de mensagens e
      // as conversas fora do recorte eram contadas como "zero".
      for (let i = 0; i < solicitadas.length; i += 200) {
        const loteIds = solicitadas.slice(i, i + 200);
        const candidatas = await db.ConversaWhatsapp.filter({ empresa_id, id: { $in: loteIds } }, '-data_ultima_mensagem', loteIds.length);
        const conversas = candidatas.filter(c => podeAcessarConversa(acesso, c));
        const ids = conversas.map(c => c.id);
        if (!ids.length) continue;
        const [recebidas, respostas, leituras] = await Promise.all([
          buscarMensagensCompletas(db, { empresa_id, conversa_id: { $in: ids }, remetente: 'cliente', status: { $ne: 'erro' } }),
          buscarMensagensCompletas(db, { empresa_id, conversa_id: { $in: ids }, remetente: 'vendedor', status: { $nin: ['erro', 'pendente'] }, mensagem_tecnica: { $ne: true } }),
          db.LeituraConversaWhatsapp.filter({ empresa_id, usuario_id: user.id, conversa_id: { $in: ids } }, '-vista_ate', 1000),
        ]);
        const parcial = contarEstados(conversas, recebidas.mensagens, respostas.mensagens, leituras, {
          recebidas: recebidas.completo,
          respostas: respostas.completo,
        });
        Object.assign(nao_visualizadas, parcial.nao_visualizadas);
        Object.assign(pendente_resposta, parcial.pendente_resposta);
        incompletos.push(...parcial.incompletos);
      }
      return Response.json({ nao_visualizadas, pendente_resposta, incompletos });
    }

    const filtroConversas = { empresa_id, status: 'ativa' };
    if (!acesso.irrestrito) {
      if (!acesso.conexoesPermitidas.length) return Response.json({ total: 0 });
      filtroConversas.connection_id = { $in: acesso.conexoesPermitidas };
    }

    const conversas = await db.ConversaWhatsapp.filter(filtroConversas, '-data_ultima_mensagem', 5000);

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

    const ids = validas.map((c) => c.id);
    if (!ids.length) return Response.json({ total: 0 });

    const [recebidas, respostas, leituras] = await Promise.all([
      buscarMensagensCompletas(db, { empresa_id, conversa_id: { $in: ids }, remetente: 'cliente', status: { $ne: 'erro' } }),
      buscarMensagensCompletas(db, { empresa_id, conversa_id: { $in: ids }, remetente: 'vendedor', status: { $nin: ['erro', 'pendente'] }, mensagem_tecnica: { $ne: true } }),
      db.LeituraConversaWhatsapp.filter({ empresa_id, usuario_id: user.id, conversa_id: { $in: ids } }, '-vista_ate', 1000),
    ]);

    const { nao_visualizadas, pendente_resposta } = contarEstados(validas, recebidas.mensagens, respostas.mensagens, leituras, {
      recebidas: recebidas.completo,
      respostas: respostas.completo,
    });

    // Badge do menu: mensagens não visualizadas contam por quantidade; quem já
    // foi visualizado mas segue sem resposta pesa 1 (o relógio da conversa).
    let total = 0;
    for (const id of Object.keys(nao_visualizadas)) {
      const vistas = nao_visualizadas[id] || 0;
      total += vistas > 0 ? vistas : ((pendente_resposta[id] || 0) > 0 ? 1 : 0);
    }
    return Response.json({ total });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});