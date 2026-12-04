import React from 'react';
import { Button } from '@/components/ui/button';
import { MessageCircle, CalendarClock, Pencil, ClipboardCheck, Car, ShieldAlert } from 'lucide-react';
import { ESTADOS_RETORNO, estadoRetorno, formatarRetorno } from './financiamentoCampos';
import { detalhesVeiculoSeguro, pendenciasVeiculoSeguro, resumoVeiculoSeguro } from './seguroVeicularCampos';

const iniciais = (nome) => String(nome || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

export default function OportunidadeCardSeguro({ oportunidade, responsaveis = [], onConversar, onReagendar, onEditar, onRegistrarRetorno }) {
  const estado = estadoRetorno(oportunidade);
  const cfg = ESTADOS_RETORNO[estado];
  const veiculo = resumoVeiculoSeguro(oportunidade);
  const detalhes = detalhesVeiculoSeguro(oportunidade);
  const pendencias = pendenciasVeiculoSeguro(oportunidade);

  return (
    <div className="mt-2 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${cfg.classe}`}>{cfg.label}</span>
        <span className="text-[10px] text-slate-500 font-medium">Proteção Veicular</span>
      </div>

      <div className="flex items-start gap-1.5 text-[11px] text-slate-700">
        <Car className="w-3.5 h-3.5 text-slate-400 mt-0.5 flex-shrink-0" />
        <span className="font-medium leading-tight">
          {oportunidade?.seg_placa ? `Placa ${String(oportunidade.seg_placa).toUpperCase()}` : veiculo || 'Veículo não informado'}
        </span>
      </div>

      {!!detalhes.length && (
        <p className="text-[11px] text-slate-500 leading-tight">{detalhes.join(' • ')}</p>
      )}

      {!!pendencias.length && oportunidade?.status === 'aberta' && (
        <div className="flex items-center gap-1 text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-0.5 w-fit">
          <ShieldAlert className="w-3 h-3 flex-shrink-0" />
          <span>Veículo a completar</span>
        </div>
      )}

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