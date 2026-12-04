// Regras compartilhadas das notificações de retorno do funil de financiamento.
// Usadas pelo agendamento por oportunidade (preparar/enviar) e pelo resumo de vencidos.

export const PRODUTO_FINANCIAMENTO = 'financiamento_de_veculos';
export const FUSO = 'America/Sao_Paulo';
export const APP_URL = 'https://app.jdpromotora.com.br';
export const TOLERANCIA_MS = 5 * 60 * 1000;
export const MAX_TENTATIVAS = 3;

export const TIPO_TRINTA = 'trinta_minutos';
export const TIPO_NA_HORA = 'na_hora';
export const TIPO_RESUMO = 'resumo_vencidos';

export function normalizarTelefone(telefone) {
  let numero = String(telefone || '').replace(/\D/g, '');
  if (!numero.startsWith('55') && numero.length >= 10 && numero.length <= 11) numero = '55' + numero;
  return numero;
}

export function formatarBRL(valor) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(valor) || 0);
}

export function formatarDataHora(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d);
}

export function partesBrasilia(data) {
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

export function valorOportunidade(o) {
  if (o?.fin_operacao === 'egv') return Number(o.fin_credito_pretendido) || 0;
  const veiculo = Number(o?.fin_valor_veiculo) || 0;
  const entrada = Math.min(Math.max(Number(o?.fin_valor_entrada) || 0, 0), veiculo);
  return Math.max(0, veiculo - entrada);
}

export function resumoVeiculo(o) {
  const nome = [o?.fin_marca, o?.fin_modelo].filter(Boolean).join(' ');
  const anos = o?.fin_ano_fabricacao
    ? (o?.fin_ano_modelo && Number(o.fin_ano_modelo) !== Number(o.fin_ano_fabricacao)
        ? `${o.fin_ano_fabricacao}/${o.fin_ano_modelo}`
        : String(o.fin_ano_fabricacao))
    : '';
  return [nome, anos, o?.fin_versao].filter(Boolean).join(' ');
}

// Prefere a instância J D Promotora, mantendo o comportamento anterior como reserva.
export function resolverConexao(conexoes) {
  const alvo = (conexoes || []).find((c) => /j\s*d\s*promotora/i.test(c.nome || '') || /jdpromotora/i.test(c.session_id || ''));
  return alvo || (conexoes || [])[0] || null;
}

export async function conexaoDaEmpresa(base44, empresaId) {
  if (!empresaId) return null;
  const conexoes = await base44.asServiceRole.entities.WhatsappConnection.filter(
    { empresa_id: empresaId, provider_type: 'dapi', is_active: true }, '-created_date', 20
  ).catch(() => []);
  return resolverConexao(conexoes);
}

export async function destinatariosDaOportunidade(base44, oport) {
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

export function tiposDaOportunidade(o) {
  return o?.fin_aviso_30min === false ? [TIPO_NA_HORA] : [TIPO_TRINTA, TIPO_NA_HORA];
}

export function horaDeEnvio(tipo, prazoIso) {
  const prazo = new Date(prazoIso).getTime();
  if (Number.isNaN(prazo)) return NaN;
  return tipo === TIPO_TRINTA ? prazo - 30 * 60 * 1000 : prazo;
}

export function chaveNotificacao(tipo, o, destinatarioId) {
  return `${tipo}:${o.id}:${o.proximo_retorno_em}:${destinatarioId}`;
}

export async function conversaDoCliente(base44, o) {
  const telefone = o.cliente_telefone || o.telefone_lead;
  if (!telefone || !o.empresa_id) return '';
  const digitos = String(telefone).replace(/\D/g, '');
  const convs = await base44.asServiceRole.entities.ConversaWhatsapp.filter(
    { empresa_id: o.empresa_id }, '-data_ultima_mensagem', 50
  ).catch(() => []);
  const achada = convs.find((c) => String(c.cliente_telefone || '').replace(/\D/g, '').endsWith(digitos.slice(-8)));
  return achada?.id || '';
}

export async function enviarTexto(base44, conexao, telefone, mensagem) {
  await base44.asServiceRole.functions.invoke('whatsappService', {
    connectionId: conexao.id,
    action: 'sendText',
    phoneNumber: telefone,
    text: mensagem,
  });
}

export function montarMensagem({ oportunidade: o, tipo, linkConversa }) {
  const responsaveis = (() => {
    try { return JSON.parse(o.responsaveis_nomes || '[]').filter(Boolean); } catch { return []; }
  })();
  const nomes = [...new Set([o.vendedor_nome, ...responsaveis].filter(Boolean))].join(', ');
  const operacao = o.fin_operacao === 'egv' ? 'EGV' : 'Financiamento';
  const categoria = { carro: 'Carro', moto: 'Moto', caminhao: 'Caminhão' }[o.fin_categoria] || '—';
  const veiculo = resumoVeiculo(o);
  const placa = o.fin_placa ? ` • Placa ${String(o.fin_placa).toUpperCase()}` : '';

  const linhas = [
    tipo === TIPO_TRINTA ? '⏰ *RETORNO EM 30 MINUTOS*' : '🔔 *RETORNO AGORA — FINANCIAMENTO*',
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

export function montarResumoVencidos(vencidos, dataHora) {
  const linhas = [`📋 *RETORNOS VENCIDOS* — ${dataHora}`, '', `Você tem ${vencidos.length} retorno(s) vencido(s):`];
  vencidos.slice(0, 10).forEach((o, i) => {
    const veiculo = resumoVeiculo(o) || 'Veículo não informado';
    linhas.push(`${i + 1}. ${o.cliente_nome || o.titulo || 'Lead'} — ${veiculo} — ${formatarDataHora(o.proximo_retorno_em)}`);
  });
  if (vencidos.length > 10) linhas.push(`... e mais ${vencidos.length - 10}.`);
  linhas.push('', `Abrir o funil: ${APP_URL}/FunilVendas`);
  return linhas.join('\n');
}