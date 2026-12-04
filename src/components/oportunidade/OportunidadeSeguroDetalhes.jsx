import React from 'react';
import SegComercialSecao from './seg/SegComercialSecao';
import SegDadosClienteSecao from './seg/SegDadosClienteSecao';
import SegVeiculoSecao from './seg/SegVeiculoSecao';
import FinResponsaveisSecao from './fin/FinResponsaveisSecao';
import FinObservacoesSecao from './fin/FinObservacoesSecao';

// Layout do funil de proteção veicular: dados do cliente (do cadastro),
// veículo para a cotação, informações comerciais, responsáveis e observações.
export default function OportunidadeSeguroDetalhes({ oportunidade, colaboradores = [], etapas = [], onUpdate, cliente }) {
  return (
    <div className="p-6 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
      <SegDadosClienteSecao cliente={cliente} oportunidade={oportunidade} />
      <SegVeiculoSecao oportunidade={oportunidade} onUpdate={onUpdate} />
      <SegComercialSecao
        oportunidade={oportunidade}
        etapas={etapas}
        cliente={cliente}
        onUpdate={onUpdate}
      />
      <FinResponsaveisSecao
        oportunidade={oportunidade}
        colaboradores={colaboradores}
        onUpdate={onUpdate}
        mostrarAviso30min={false}
      />
      <FinObservacoesSecao oportunidade={oportunidade} onUpdate={onUpdate} />
    </div>
  );
}