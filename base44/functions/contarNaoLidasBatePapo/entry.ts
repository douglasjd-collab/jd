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
 * Quantas mensagens do cliente ainda pesam como alerta em cada conversa.
 * - `naoVistas`: mensagens posteriores à última visualização do usuário no CRM.
 * - `aguardando`: o cliente falou depois da última resposta humana.
 * A conversa vale no mínimo 1 enquanto estiver pendente, para o alerta nunca
 * desaparecer sem que o atendente tenha visto e respondido.
 */
function contarPendentes(conversas, recebidas, respostas, leituras, completude = {}) {
  const recebidasCompletas = completude.recebidas !== false;
  const respostasCompletas = completude.respostas !== false;
  const vistas = new Map();
  for (const registro of leituras || []) {
    const t = tempo(registro.vista_ate);
    if (t > (vistas.get(registro.conversa_id) || 0)) vistas.set(registro.conversa_id, t);
  }

  const ultimaResposta = new Map();
  const ultimaHumana = new Map();
  for (const mensagem of respostas || []) {
    const t = tempo(mensagem.data_envio);
    if (t > (ultimaResposta.get(mensagem.conversa_id) || 0)) ultimaResposta.set(mensagem.conversa_id, t);
    if (!mensagemHumanaEnviada(mensagem)) continue;
    if (t > (ultimaHumana.get(mensagem.conversa_id) || 0)) ultimaHumana.set(mensagem.conversa_id, t);
  }

  const doCliente = new Map();
  for (const mensagem of recebidas || []) {
    if (mensagem.status === 'erro') continue;
    const atual = doCliente.get(mensagem.conversa_id) || { ultima: 0, pendentes: 0, naoVistas: 0 };
    const t = tempo(mensagem.data_envio);
    if (t > atual.ultima) atual.ultima = t;
    if (t > (ultimaResposta.get(mensagem.conversa_id) || 0)) atual.pendentes += 1;
    if (t > (vistas.get(mensagem.conversa_id) || 0)) atual.naoVistas += 1;
    doCliente.set(mensagem.conversa_id, atual);
  }

  const resultado = {};
  const incompletos = [];
  for (const conversa of conversas) {
    const dados = doCliente.get(conversa.id);
    if (!dados) {
      // Sem mensagem do cliente no recorte consultado. Só é zero de verdade se a
      // consulta foi completa: janela truncada não pode apagar o alerta existente.
      if (recebidasCompletas) resultado[conversa.id] = 0;
      else incompletos.push(conversa.id);
      continue;
    }
    const pendentes = dados.pendentes || 0;
    // Sem as respostas completas não é possível afirmar que a pendência continua.
    if (pendentes > 0 && !respostasCompletas) {
      incompletos.push(conversa.id);
      continue;
    }
    const aguardandoHumano = conversa.status === 'ativa'
      && dados.ultima > (ultimaHumana.get(conversa.id) || 0);
    // Lote que o cliente mandou e ninguém respondeu: conta as mensagens.
    if (pendentes > 0) {
      resultado[conversa.id] = pendentes;
    } else if (aguardandoHumano || (dados.naoVistas || 0) > 0) {
      // Já respondida (pelo celular, por automação ou IA), mas ainda não aberta
      // no CRM, ou aguardando resposta humana: mantém 1 alerta na conversa.
      resultado[conversa.id] = 1;
    } else {
      resultado[conversa.id] = 0;
    }
  }
  return { por_conversa: resultado, incompletos };
}

// Contador do badge "Bate - Papo" no menu e da bolinha das conversas.
//
// O alerta acompanha o que o ATENDENTE ainda precisa fazer no CRM — nunca o que
// o aparelho ou o provedor marcaram como lido. Duas situações mantêm o alerta:
//   1. mensagens do cliente que ESTE usuário ainda não visualizou no CRM
//      (LeituraConversaWhatsapp), mesmo que tenham sido lidas no celular;
//   2. conversa em que o cliente falou por último e ainda não recebeu resposta
//      humana — mensagem automática, campanha, IA ou envio pelo celular não
//      contam como resposta.
// Uma resposta pelo celular, uma leitura no aparelho (chats.update) ou um
// disparo automático não apagam mais o alerta: ele só sai quando o atendente
// abre a conversa no CRM e responde.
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
      if (!solicitadas.length) return Response.json({ por_conversa: {}, incompletos: [] });
      const por_conversa = {};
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
        const parcial = contarPendentes(conversas, recebidas.mensagens, respostas.mensagens, leituras, {
          recebidas: recebidas.completo,
          respostas: respostas.completo,
        });
        Object.assign(por_conversa, parcial.por_conversa);
        incompletos.push(...parcial.incompletos);
      }
      return Response.json({ por_conversa, incompletos });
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

    const { por_conversa: porConversa } = contarPendentes(validas, recebidas.mensagens, respostas.mensagens, leituras, {
      recebidas: recebidas.completo,
      respostas: respostas.completo,
    });
    const total = Object.values(porConversa).reduce((soma, valor) => soma + valor, 0);
    return Response.json({ total });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
});