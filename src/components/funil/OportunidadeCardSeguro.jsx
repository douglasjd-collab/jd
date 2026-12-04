import React from 'react';
import { Car, ShieldAlert } from 'lucide-react';
import { ESTADOS_RETORNO, estadoRetorno } from './financiamentoCampos';
import { detalhesVeiculoSeguro, pendenciasVeiculoSeguro, resumoVeiculoSeguro } from './seguroVeicularCampos';

export default function OportunidadeCardSeguro({ oportunidade }) {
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
    </div>
  );
}