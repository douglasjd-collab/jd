import React from 'react';
import { Button } from '@/components/ui/button';
import { MessageCircle, CalendarClock, Pencil, ClipboardCheck, Car } from 'lucide-react';
import {
  ESTADOS_RETORNO,
  estadoRetorno,
  formatarBRL,
  formatarRetorno,
  resumoVeiculo,
  rotuloCategoria,
  rotuloOperacao,
  valorOportunidade,
} from './financiamentoCampos';

const iniciais = (nome) => String(nome || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

export default function OportunidadeCardFinanciamento({ oportunidade, responsaveis = [], onConversar, onReagendar, onEditar, onRegistrarRetorno }) {
  const estado = estadoRetorno(oportunidade);
  const cfg = ESTADOS_RETORNO[estado];
  const veiculo = resumoVeiculo(oportunidade);
  const egv = oportunidade?.fin_operacao === 'egv';

  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${cfg.classe}`}>{cfg.label}</span>
        <span className="text-[10px] text-slate-500 font-medium">{rotuloOperacao(oportunidade)} • {rotuloCategoria(oportunidade)}</span>
      </div>

      {(veiculo || oportunidade?.fin_placa) && (
        <div className="flex items-start gap-1.5 text-[11px] text-slate-700">
          <Car className="w-3.5 h-3.5 text-slate-400 mt-0.5 flex-shrink-0" />
          <span className="font-medium leading-tight">
            {veiculo || 'Veículo sem descrição'}
            {oportunidade?.fin_placa ? ` • ${String(oportunidade.fin_placa).toUpperCase()}` : ''}
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[11px]">
        <span className="text-slate-500">Veículo</span>
        <span className="text-right font-semibold text-slate-800">{formatarBRL(oportunidade?.fin_valor_veiculo)}</span>
        <span className="text-slate-500">{egv ? 'Crédito' : 'Entrada'}</span>
        <span className="text-right font-semibold text-slate-800">
          {formatarBRL(egv ? oportunidade?.fin_credito_pretendido : oportunidade?.fin_valor_entrada)}
        </span>
        <span className="text-slate-500">Oportunidade</span>
        <span className="text-right font-bold text-emerald-700">
          {formatarBRL(oportunidade?.fin_valor_oportunidade || valorOportunidade(oportunidade))}
        </span>
      </div>

      <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
        <CalendarClock className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
        {oportunidade?.proximo_retorno_em ? (
          <span>{formatarRetorno(oportunidade.proximo_retorno_em)}</span>
        ) : (
          <span className="text-slate-400">Sem previsão de retorno</span>
        )}
      </div>

      {responsaveis.length > 0 && (
        <div className="flex items-center gap-1">
          {responsaveis.slice(0, 4).map((r) => (
            <span
              key={r.id || r.nome}
              title={r.nome}
              className="w-5 h-5 rounded-full bg-[#1e3a5f] text-white text-[9px] font-bold flex items-center justify-center"
            >
              {iniciais(r.nome)}
            </span>
          ))}
          {responsaveis.length > 4 && <span className="text-[10px] text-slate-500">+{responsaveis.length - 4}</span>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-1 pt-1 border-t border-slate-100">
        <Button size="sm" variant="ghost" className="h-7 text-[11px] gap-1 justify-start text-emerald-700 hover:bg-emerald-50" onClick={onConversar}>
          <MessageCircle className="w-3 h-3" /> Conversar
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-[11px] gap-1 justify-start text-slate-700 hover:bg-slate-100" onClick={onReagendar}>
          <CalendarClock className="w-3 h-3" /> Reagendar
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-[11px] gap-1 justify-start text-slate-700 hover:bg-slate-100" onClick={onEditar}>
          <Pencil className="w-3 h-3" /> Editar
        </Button>
        <Button size="sm" variant="ghost" className="h-7 text-[11px] gap-1 justify-start text-blue-700 hover:bg-blue-50" onClick={onRegistrarRetorno}>
          <ClipboardCheck className="w-3 h-3" /> Retorno
        </Button>
      </div>
    </div>
  );
}