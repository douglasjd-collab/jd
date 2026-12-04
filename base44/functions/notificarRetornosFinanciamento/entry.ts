import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

// Notificações de retorno do funil de financiamento de veículos.
// Regras do projeto aprovado:
// - avisa cada responsável na hora do retorno e, se ativado, 30 minutos antes;
// - resumo de vencidos às 08h, 10h, 13h e 16h (Brasília);
// - sem duplicidade (chave por oportunidade + prazo + destinatário);
// - retry por destinatário, histórico e cancelamento quando o prazo muda.

const PRODUTO = 'financiamento_de_veculos';
const FUSO = 'America/Sao_Paulo';
const APP_URL = 'https://app.jdpromotora.com.br';
const HORARIOS_RESUMO = [8, 10, 13, 16];
const MAX_TENTATIVAS = 3;
const JANELA_NA_HORA_MS = 6 * 60 * 60 * 1000;

function normalizarTelefone(telefone) {
  let numero = String(telefone || '').replace(/\D/g, '');
  if (!numero.startsWith('55') && numero.length >= 10 && numero.length <= 11) numero = '55' + numero;
  return numero;
}

function formatarBRL(valor) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(valor) || 0);
}

function formatarDataHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d);
}

function partesBrasilia(data) {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(data).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  return {
    data: `${partes.year}-${partes.month}-${partes.day}`,
    hora: Number(partes.hour),
    minuto: Number(partes.minute),
  };
}

function valorOportunidade(o) {
  if (o?.fin_operacao === 'egv') return Number(o.fin_credito_pretendido) || 0;
  const veiculo = Number(o?.fin_valor_veiculo) || 0;
  const entrada = Math.min(Math.max(Number(o?.fin_valor_entrada) || 0, 0), veiculo);
  return Math.max(0, veiculo - entrada);
}

function resumoVeiculo(o) {
  const nome = [o?.fin_marca, o?.fin_modelo].filter(Boolean).join(' ');
  const anos = o?.fin_ano_fabricacao
    ? (o?.fin_ano_modelo && Number(o.fin_ano_modelo) !== Number(o.fin_ano_fabricacao)
        ? `${o.fin_ano_fabricacao}/${o.fin_ano_modelo}`
        : String(o.fin_ano_fabricacao))
    : '';
  return [nome, anos, o?.fin_versao].filter(Boolean).join(' ');
}

// Prefere a instância J D Promotora, mantendo o comportamento anterior como reserva.
function resolverConexao(conexoes) {
  const alvo = conexoes.find((c) => /j\s*d\s*promotora/i.test(c.nome || '') || /jdpromotora/i.test(c.session_id || ''));
  return alvo || conexoes[0] || null;
}

async function destinatariosDaOportunidade(base44, oport) {
  const ids = new Set();
  if (oport.vendedor_id) ids.add(oport.vendedor_id);
  try {
    const extras = JSON.parse(oport.responsaveis_ids || '[]');
    if (Array.isArray(extras)) extras.forEach((id) => id && ids.add(id));
  } catch (_) { /* legado sem JSON válido */ }

  const lista = [];
  const vistos = new Set();
  for (const id of ids) {
    let colab = (await base44.asServiceRole.entities.Colaborador.filter({ id }, '-created_date', 1).catch(() => []))[0];
    if (!colab) {
      colab = (await base44.asServiceRole.entities.Colaborador.filter({ user_id: id }, '-created_date', 1).catch(() => []))[0];
    }
    const telefone = normalizarTelefone(colab?.telefone);
    if (!telefone || vistos.has(telefone)) continue;
    vistos.add(telefone);
    lista.push({ id: colab.id, nome: colab.nome || oport.vendedor_nome || 'Responsável', telefone });
  }
  return lista;
}

function montarMensagem({ oportunidade: o, tipo, linkConversa }) {
  const responsaveis = (() => {
    try { return JSON.parse(o.responsaveis_nomes || '[]').filter(Boolean); } catch { return []; }
  })();
  const nomes = [...new Set([o.vendedor_nome, ...responsaveis].filter(Boolean))].join(', ');
  const operacao = o.fin_operacao === 'egv' ? 'EGV' : 'Financiamento';
  const categoria = { carro: 'Carro', moto: 'Moto', caminhao: 'Caminhão' }[o.fin_categoria] || '—';
  const veiculo = resumoVeiculo(o);
  const placa = o.fin_placa ? ` • Placa ${String(o.fin_placa).toUpperCase()}` : '';

  const linhas = [
    tipo === 'trinta_minutos' ? '⏰ *RETORNO EM 30 MINUTOS*' : '🔔 *RETORNO AGORA — FINANCIAMENTO*',
    '',
    `👤 Cliente: ${o.cliente_nome || o.titulo || '—'}`,
    o.cliente_telefone || o.telefone_lead ? `📱 Telefone: ${o.cliente_telefone || o.telefone_lead}` : '',
    o.origem ? `🎯 Origem: ${o.origem}` : '',
    `🚗 Operação: ${operacao} • ${categoria}`,
    veiculo ? `🚙 Veículo: ${veiculo}${placa}` : (placa ? `🚙 Veículo:${placa}` : ''),
    o.fin_valor_veiculo ? `💰 Valor do veículo: ${formatarBRL(o.fin_valor_veiculo)}` : '',
    o.fin_operacao === 'egv'
      ? (o.fin_credito_pretendido ? `💳 Crédito pretendido: ${formatarBRL(o.fin_credito_pretendido)}` : '')
      : `💵 Entrada: ${formatarBRL(o.fin_valor_entrada)}`,
    `📊 Valor da oportunidade: ${formatarBRL(valorOportunidade(o))}`,
    o.etapa_nome ? `📌 Etapa: ${o.etapa_nome}` : '',
    `⏰ Prazo: ${formatarDataHora(o.proximo_retorno_em)} (Brasília)`,
    nomes ? `👥 Responsáveis: ${nomes}` : '',
    '',
    `Abrir oportunidade: ${APP_URL}/FunilVendas?oportunidade_id=${o.id}`,
    linkConversa ? `Conversar com o cliente: ${APP_URL}/BatePapo?conversa_id=${linkConversa}` : '',
  ];
  return linhas.filter((l) => l !== '').join('\n');
}

function montarResumoVencidos(vencidos, dataHora) {
  const linhas = [`📋 *RETORNOS VENCIDOS* — ${dataHora}`, '', `Você tem ${vencidos.length} retorno(s) vencido(s):`];
  vencidos.slice(0, 10).forEach((o, i) => {
    const veiculo = resumoVeiculo(o) || 'Veículo não informado';
    linhas.push(`${i + 1}. ${o.cliente_nome || o.titulo || 'Lead'} — ${veiculo} — ${formatarDataHora(o.proximo_retorno_em)}`);
  });
  if (vencidos.length > 10) linhas.push(`... e mais ${vencidos.length - 10}.`);
  linhas.push('', `Abrir o funil: ${APP_URL}/FunilVendas`);
  return linhas.join('\n');
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Não autenticado' }, { status: 401 });
    const ehAdmin = user.role === 'admin' || ['admin', 'master', 'super_admin'].includes(user.perfil);
    if (!ehAdmin) return Response.json({ error: 'Sem permissão' }, { status: 403 });

    const body = await req.json().catch(() => ({}));
    const simular = body?.simular === true;
    const agora = new Date();
    const { data: dataBrasilia, hora, minuto } = partesBrasilia(agora);

    const oportunidades = (await base44.asServiceRole.entities.Oportunidade.filter(
      { produto: PRODUTO, status: 'aberta' }, '-created_date', 2000
    )).filter((o) => o.proximo_retorno_em);

    const conexoesPorEmpresa = new Map();
    const conexaoDaEmpresa = async (empresaId) => {
      if (conexoesPorEmpresa.has(empresaId)) return conexoesPorEmpresa.get(empresaId);
      const conexoes = await base44.asServiceRole.entities.WhatsappConnection.filter(
        { empresa_id: empresaId, provider_type: 'dapi', is_active: true }, '-created_date', 20
      ).catch(() => []);
      const conexao = resolverConexao(conexoes);
      conexoesPorEmpresa.set(empresaId, conexao);
      return conexao;
    };

    const conversaDoCliente = async (o) => {
      const telefone = o.cliente_telefone || o.telefone_lead;
      if (!telefone || !o.empresa_id) return '';
      const digitos = String(telefone).replace(/\D/g, '');
      const convs = await base44.asServiceRole.entities.ConversaWhatsapp.filter(
        { empresa_id: o.empresa_id }, '-data_ultima_mensagem', 50
      ).catch(() => []);
      const achada = convs.find((c) => String(c.cliente_telefone || '').replace(/\D/g, '').endsWith(digitos.slice(-8)));
      return achada?.id || '';
    };

    const enviar = async (conexao, destinatario, mensagem) => {
      await base44.asServiceRole.functions.invoke('whatsappService', {
        connectionId: conexao.id,
        action: 'sendText',
        phoneNumber: destinatario.telefone,
        text: mensagem,
      });
    };

    const processados = [];
    let enviadas = 0;
    let erros = 0;
    let canceladas = 0;

    for (const o of oportunidades) {
      const retorno = new Date(o.proximo_retorno_em);
      if (Number.isNaN(retorno.getTime())) continue;
      const diffMs = retorno.getTime() - agora.getTime();

      const tipos = [];
      if (diffMs <= 0 && Math.abs(diffMs) <= JANELA_NA_HORA_MS) tipos.push('na_hora');
      if (o.fin_aviso_30min !== false && diffMs > 0 && diffMs <= 30 * 60 * 1000) tipos.push('trinta_minutos');
      if (!tipos.length) continue;

      // Prazos alterados: o que estava pendente para o prazo antigo deixa de valer.
      const anteriores = await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.filter(
        { oportunidade_id: o.id }, '-created_date', 50
      ).catch(() => []);
      for (const n of anteriores) {
        if (n.retorno_em === o.proximo_retorno_em) continue;
        if (!['pendente', 'erro'].includes(n.status)) continue;
        if (simular) continue;
        await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(n.id, { status: 'cancelada' });
        canceladas++;
      }

      const destinatarios = await destinatariosDaOportunidade(base44, o);
      if (!destinatarios.length) continue;
      const conexao = await conexaoDaEmpresa(o.empresa_id);
      const linkConversa = await conversaDoCliente(o);

      for (const tipo of tipos) {
        for (const destinatario of destinatarios) {
          const chave = `${tipo}:${o.id}:${o.proximo_retorno_em}:${destinatario.id}`;
          const existente = (await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.filter(
            { chave }, '-created_date', 1
          ).catch(() => []))[0];

          if (existente?.status === 'enviada' || existente?.status === 'cancelada') continue;
          if (existente?.status === 'erro' && Number(existente.tentativas || 0) >= MAX_TENTATIVAS) continue;

          const mensagem = montarMensagem({ oportunidade: o, tipo, linkConversa });
          processados.push({ chave, destinatario: destinatario.nome, oportunidade: o.titulo, tipo });

          if (simular) continue;
          if (!conexao) { erros++; continue; }

          let registro = existente;
          if (!registro) {
            registro = await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.create({
              empresa_id: o.empresa_id,
              oportunidade_id: o.id,
              destinatario_id: destinatario.id,
              destinatario_nome: destinatario.nome,
              destinatario_telefone: destinatario.telefone,
              tipo,
              chave,
              retorno_em: o.proximo_retorno_em,
              status: 'pendente',
              tentativas: 0,
              connection_id: conexao.id,
              mensagem,
            });
          }

          try {
            await enviar(conexao, destinatario, mensagem);
            await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(registro.id, {
              status: 'enviada',
              enviada_em: new Date().toISOString(),
              tentativas: Number(registro.tentativas || 0) + 1,
              connection_id: conexao.id,
              mensagem,
              ultimo_erro: '',
            });
            enviadas++;
          } catch (e) {
            erros++;
            await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(registro.id, {
              status: 'erro',
              tentativas: Number(registro.tentativas || 0) + 1,
              ultimo_erro: e.message,
            });
          }
        }
      }
    }

    // Resumo de vencidos nos horários 08h, 10h, 13h e 16h (Brasília).
    let resumos = 0;
    if (HORARIOS_RESUMO.includes(hora) && minuto < 10) {
      const vencidos = oportunidades.filter((o) => new Date(o.proximo_retorno_em).getTime() < agora.getTime());
      if (vencidos.length) {
        const porDestinatario = new Map();
        for (const o of vencidos) {
          for (const destinatario of await destinatariosDaOportunidade(base44, o)) {
            const atual = porDestinatario.get(destinatario.id) || { destinatario, itens: [] };
            if (!atual.itens.some((i) => i.id === o.id)) atual.itens.push(o);
            porDestinatario.set(destinatario.id, atual);
          }
        }
        const dataHora = formatarDataHora(agora.toISOString());
        for (const { destinatario, itens } of porDestinatario.values()) {
          const chave = `resumo_vencidos:${dataBrasilia}:${hora}:${destinatario.id}`;
          const existente = (await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.filter(
            { chave }, '-created_date', 1
          ).catch(() => []))[0];
          if (existente?.status === 'enviada') continue;

          const empresaId = itens[0].empresa_id;
          const conexao = await conexaoDaEmpresa(empresaId);
          const mensagem = montarResumoVencidos(itens, dataHora);
          processados.push({ chave, destinatario: destinatario.nome, tipo: 'resumo_vencidos', itens: itens.length });
          if (simular || !conexao) continue;

          const registro = existente || await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.create({
            empresa_id: empresaId,
            tipo: 'resumo_vencidos',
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
            await enviar(conexao, destinatario, mensagem);
            await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(registro.id, {
              status: 'enviada', enviada_em: new Date().toISOString(),
              tentativas: Number(registro.tentativas || 0) + 1, mensagem, ultimo_erro: '',
            });
            resumos++;
          } catch (e) {
            await base44.asServiceRole.entities.NotificacaoRetornoFinanciamento.update(registro.id, {
              status: 'erro', tentativas: Number(registro.tentativas || 0) + 1, ultimo_erro: e.message,
            });
          }
        }
      }
    }

    return Response.json({
      success: true,
      simulado: simular,
      oportunidades: oportunidades.length,
      enviadas,
      erros,
      resumos,
      canceladas,
      agendadas: processados,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}