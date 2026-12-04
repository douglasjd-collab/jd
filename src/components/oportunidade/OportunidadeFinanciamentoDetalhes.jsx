import React from 'react';
import FinComercialSecao from './fin/FinComercialSecao';
import FinVeiculoSecao from './fin/FinVeiculoSecao';
import FinResponsaveisSecao from './fin/FinResponsaveisSecao';
import FinObservacoesSecao from './fin/FinObservacoesSecao';

// Layout aprovado do funil de financiamento de veículos, em quatro seções.
export default function OportunidadeFinanciamentoDetalhes({ oportunidade, colaboradores = [], etapas = [], onUpdate, cliente }) {
  return (
    <div className="p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
      <FinComercialSecao
        oportunidade={oportunidade}
        etapas={etapas}
        cliente={cliente}
        onUpdate={onUpdate}
      />
      <FinVeiculoSecao oportunidade={oportunidade} onUpdate={onUpdate} />
      <FinResponsaveisSecao
        oportunidade={oportunidade}
        colaboradores={colaboradores}
        onUpdate={onUpdate}
      />
      <FinObservacoesSecao oportunidade={oportunidade} onUpdate={onUpdate} />
    </div>
  );
}