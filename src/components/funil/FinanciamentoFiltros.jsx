import React from 'react';
import { correspondeResponsavel } from './filtrosFunil';
import { estadoRetorno, formatarBRL, valorOportunidade } from './financiamentoCampos';

export const FILTROS_FINANCIAMENTO = [
  { chave: null, label: 'Todas' },
  { chave: 'minhas', label: 'Minhas' },
  { chave: 'hoje', label: 'Hoje' },
  { chave: 'vencidas', label: 'Vencidas' },
  { chave: 'sem_previsao', label: 'Sem previsão' },
  { chave: 'aprovados', label: 'Aprovados' },
  { chave: 'financiamento', label: 'Financiamento' },
  { chave: 'egv', label: 'EGV' },
];

const aprovada = (o) =>
  /cr[eé]dito aprovado/i.test(o?.etapa_nome || '') ||
  o?.ultimo_retorno_resultado === 'credito_aprovado';

export function correspondeFiltroFinanciamento(o, filtro, currentUser) {
  if (!filtro) return true;
  const estado = estadoRetorno(o);
  if (filtro === 'minhas') return correspondeResponsavel(o, currentUser);
  if (filtro === 'hoje') return estado === 'hoje' || estado === 'agora';
  if (filtro === 'vencidas') return estado === 'vencido';
  if (filtro === 'sem_previsao') return estado === 'sem_previsao';
  if (filtro === 'aprovados') return aprovada(o);
  if (filtro === 'financiamento') return o?.fin_operacao !== 'egv';
  if (filtro === 'egv') return o?.fin_operacao === 'egv';
  return true;
}

export default function FinanciamentoFiltros({ oportunidades = [], filtro, onChange }) {
  const contar = (chave) => oportunidades.filter((o) => correspondeFiltroFinanciamento(o, chave)).length;
  const noPrazo = oportunidades.filter((o) => ['no_prazo', 'hoje', 'agora'].includes(estadoRetorno(o))).length;
  const vencidas = contar('vencidas');
  const semPrevisao = contar('sem_previsao');
  const total = oportunidades.reduce((s, o) => s + (Number(o.fin_valor_oportunidade) || valorOportunidade(o)), 0);

  return (
    <div className="space-y-2 rounded-xl border border-blue-100 bg-blue-50/40 p-2.5">
      <div className="flex items-center gap-1.5 flex-wrap">
        {FILTROS_FINANCIAMENTO.map((f) => {
          const ativo = filtro === f.chave;
          const qtd = contar(f.chave);
          return (
            <button
              key={String(f.chave)}
              onClick={() => onChange(f.chave)}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-all ${
                ativo
                  ? 'bg-[#1e3a5f] text-white border-[#1e3a5f]'
                  : f.chave === 'vencidas' && qtd > 0
                    ? 'bg-red-50 text-red-600 border-red-200 hover:bg-red-100'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
              }`}
            >
              {f.label}
              {qtd > 0 && <span className={`ml-1.5 text-[10px] font-bold ${ativo ? 'text-white/80' : 'text-slate-400'}`}>{qtd}</span>}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-4 flex-wrap text-[11px] text-slate-600">
        <span><b className="text-slate-900">{oportunidades.length}</b> oportunidades</span>
        <span><b className="text-emerald-700">{noPrazo}</b> no prazo</span>
        <span><b className={vencidas ? 'text-red-600' : 'text-slate-900'}>{vencidas}</b> vencidas</span>
        <span><b className="text-amber-600">{semPrevisao}</b> sem previsão</span>
        <span>Valor: <b className="text-slate-900">{formatarBRL(total)}</b></span>
      </div>
    </div>
  );
}