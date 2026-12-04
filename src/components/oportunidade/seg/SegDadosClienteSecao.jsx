import React from 'react';
import { User, Phone, Mail, MapPin } from 'lucide-react';
import CardSecao from '../fin/CardSecao';
import { dadosClienteSeguro } from '@/components/funil/seguroVeicularCampos';

function Linha({ label, valor, Icone }) {
  return (
    <div className="flex items-start gap-2">
      <Icone className="w-4 h-4 text-slate-400 mt-0.5 flex-shrink-0" />
      <div className="min-w-0">
        <p className="text-xs text-slate-400">{label}</p>
        <p className={`text-sm break-words ${valor ? 'font-medium text-slate-800' : 'text-slate-400 italic'}`}>
          {valor || 'Não informado no cadastro'}
        </p>
      </div>
    </div>
  );
}

// Dados que vêm do cadastro do cliente, usados na cotação da proteção veicular.
export default function SegDadosClienteSecao({ cliente, oportunidade }) {
  const dados = dadosClienteSeguro(cliente);
  const nome = dados.nome || oportunidade?.cliente_nome || '';
  const telefone = dados.telefone || oportunidade?.cliente_telefone || oportunidade?.telefone_lead || '';

  return (
    <CardSecao title="Dados do cliente" icon={User} cor="green">
      {!cliente && (
        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
          Vincule um cliente à oportunidade para preencher os dados automaticamente.
        </p>
      )}
      <Linha label="Nome" valor={nome} Icone={User} />
      <Linha label="Telefone" valor={telefone} Icone={Phone} />
      <Linha label="E-mail" valor={dados.email} Icone={Mail} />
      <Linha label="Endereço completo" valor={dados.endereco} Icone={MapPin} />
    </CardSecao>
  );
}