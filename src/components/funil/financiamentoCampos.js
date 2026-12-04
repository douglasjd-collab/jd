// Regras compartilhadas do funil de financiamento de veículos.
export const PRODUTO_FINANCIAMENTO = 'financiamento_de_veculos';

export const ehFinanciamento = (o) => o?.produto === PRODUTO_FINANCIAMENTO;

export const paraNumero = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const texto = String(v ?? '').trim();
  if (!texto) return 0;
  const limpo = texto.replace(/[^\d,.-]/g, '');
  const normalizado = limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : 0;
};

export const formatarBRL = (v) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(paraNumero(v));

// Financiamento: valor do veículo menos a entrada. EGV: crédito pretendido.
export function valorOportunidade(o) {
  if (!o) return 0;
  if (o.fin_operacao === 'egv') return Math.max(0, paraNumero(o.fin_credito_pretendido));
  const veiculo = paraNumero(o.fin_valor_veiculo);
  const entrada = Math.max(0, paraNumero(o.fin_valor_entrada));
  return Math.max(0, veiculo - Math.min(entrada, veiculo));
}

export function resumoVeiculo(o) {
  if (!o) return '';
  const partes = [o.fin_marca, o.fin_modelo].filter(Boolean).join(' ');
  const anos = o.fin_ano_fabricacao
    ? (o.fin_ano_modelo && Number(o.fin_ano_modelo) !== Number(o.fin_ano_fabricacao)
        ? `${o.fin_ano_fabricacao}/${o.fin_ano_modelo}`
        : String(o.fin_ano_fabricacao))
    : '';
  return [partes, anos, o.fin_versao].filter(Boolean).join(' • ');
}

export const rotuloOperacao = (o) => (o?.fin_operacao === 'egv' ? 'EGV' : 'Financiamento');

export const rotuloCategoria = (o) => {
  const mapa = { carro: 'Carro', moto: 'Moto', caminhao: 'Caminhão' };
  return mapa[o?.fin_categoria] || '—';
};

// Data/hora de retorno (instante UTC) exibida em Brasília.
export function formatarRetorno(iso, comHora = true) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(comHora ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(d);
}

// Converte ISO (UTC) para o valor de um input datetime-local em Brasília (UTC-3).
export function paraInputBrasilia(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000);
  return local.toISOString().slice(0, 16);
}

// Converte o valor do input datetime-local (Brasília) para ISO em UTC.
export function deInputBrasilia(valor) {
  if (!valor) return '';
  const comSegundos = valor.length === 16 ? `${valor}:00` : valor;
  const d = new Date(`${comSegundos}-03:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export const ESTADOS_RETORNO = {
  sem_previsao: { label: 'Sem previsão', classe: 'bg-slate-100 text-slate-600 border-slate-200' },
  no_prazo: { label: 'No prazo', classe: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  hoje: { label: 'Vence hoje', classe: 'bg-amber-50 text-amber-700 border-amber-200' },
  agora: { label: 'Retorno agora', classe: 'bg-blue-50 text-blue-700 border-blue-200' },
  vencido: { label: 'Vencido', classe: 'bg-red-50 text-red-700 border-red-200' },
};

export function estadoRetorno(o, agora = new Date()) {
  if (!o?.proximo_retorno_em) return 'sem_previsao';
  const retorno = new Date(o.proximo_retorno_em);
  if (Number.isNaN(retorno.getTime())) return 'sem_previsao';
  const diffMin = (retorno.getTime() - agora.getTime()) / 60000;
  if (diffMin < -5) return 'vencido';
  if (diffMin <= 15) return 'agora';
  const diaRetorno = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(retorno);
  const diaHoje = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(agora);
  return diaRetorno === diaHoje ? 'hoje' : 'no_prazo';
}

// Antes da análise de crédito o veículo precisa estar identificado:
// sem placa, marca, modelo e ano de fabricação são obrigatórios.
export function validarVeiculoParaAnalise(o) {
  if (!o) return null;
  const temPlaca = String(o.fin_placa || '').trim().length > 0;
  if (temPlaca) return null;
  const faltando = [];
  if (!String(o.fin_marca || '').trim()) faltando.push('marca');
  if (!String(o.fin_modelo || '').trim()) faltando.push('modelo');
  if (!paraNumero(o.fin_ano_fabricacao)) faltando.push('ano de fabricação');
  if (!faltando.length) return null;
  return `Sem placa, informe ${faltando.join(', ')} antes de enviar para análise de crédito.`;
}

export function nomeEtapaAnalise(etapas = []) {
  return etapas.find((e) => /an[aá]lise de cr[eé]dito/i.test(e.nome || ''));
}