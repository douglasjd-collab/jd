import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { User, Phone, Tag, Calendar, Check, CheckCircle2, XCircle, DollarSign } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import CardSecao from '../fin/CardSecao';
import { validarVeiculoSeguro } from '@/components/funil/seguroVeicularCampos';

function Info({ label, valor, Icone }) {
  if (!valor) return null;
  return (
    <div className="flex items-start gap-2">
      {Icone && <Icone className="w-4 h-4 text-slate-400 mt-0.5 flex-shrink-0" />}
      <div className="min-w-0">
        <p className="text-xs text-slate-400">{label}</p>
        <p className="text-sm font-medium text-slate-800 break-words">{valor}</p>
      </div>
    </div>
  );
}

export default function SegComercialSecao({ oportunidade, etapas = [], cliente, onUpdate }) {
  const queryClient = useQueryClient();
  const [novaEtapaId, setNovaEtapaId] = useState('');
  const [movendo, setMovendo] = useState(false);

  const etapasDoProduto = etapas
    .filter((e) => !oportunidade?.produto || e.produto === oportunidade.produto)
    .sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
  const etapaAtual = etapas.find((e) => e.id === oportunidade?.etapa_id);
  const etapaAnalise = etapasDoProduto.find((e) => /an[aá]lise/i.test(e.nome || ''));

  const mover = async (etapaId) => {
    const etapa = etapas.find((e) => e.id === etapaId);
    if (!etapa) return;
    // A análise só começa com o veículo identificado (placa ou dados essenciais).
    if (etapaAnalise && (etapa.ordem || 0) >= (etapaAnalise.ordem || 0)) {
      const erro = validarVeiculoSeguro(oportunidade);
      if (erro) { toast.error(erro); return; }
    }
    setMovendo(true);
    try {
      await onUpdate(oportunidade.id, {
        etapa_id: etapaId,
        etapa_nome: etapa.nome || '',
        data_ultima_movimentacao: new Date().toISOString(),
        status: etapa.tipo === 'ganho' ? 'ganha' : etapa.tipo === 'perdida' ? 'perdida' : 'aberta',
      });
      await base44.entities.MovimentacaoFunil.create({
        oportunidade_id: oportunidade.id,
        etapa_origem_id: oportunidade.etapa_id,
        etapa_origem_nome: oportunidade.etapa_nome || '',
        etapa_destino_id: etapaId,
        etapa_destino_nome: etapa.nome || '',
      });
      queryClient.invalidateQueries({ queryKey: ['movimentacoes-oportunidade', oportunidade.id] });
      toast.success('Etapa atualizada');
      setNovaEtapaId('');
    } finally {
      setMovendo(false);
    }
  };

  return (
    <CardSecao title="Informações comerciais" icon={User} cor="orange">
      <Info label="Cliente" valor={cliente?.nome_completo || cliente?.pj_razao_social || oportunidade.cliente_nome} Icone={User} />
      <Info label="Telefone" valor={oportunidade.cliente_telefone || oportunidade.telefone_lead} Icone={Phone} />
      <Info label="Origem" valor={oportunidade.origem} Icone={Tag} />
      <Info
        label="Cadastro do lead"
        valor={oportunidade.data_cadastro_lead ? format(new Date(`${oportunidade.data_cadastro_lead}T12:00:00`), 'dd/MM/yyyy') : null}
        Icone={Calendar}
      />
      <Info
        label="Valor do seguro"
        valor={oportunidade.valor_estimado
          ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(oportunidade.valor_estimado)
          : null}
        Icone={DollarSign}
      />
      <Info label="Etapa atual" valor={etapaAtual?.nome || oportunidade.etapa_nome} Icone={Tag} />
      <Info
        label="Última movimentação"
        valor={oportunidade.data_ultima_movimentacao ? format(new Date(oportunidade.data_ultima_movimentacao), 'dd/MM/yyyy HH:mm') : null}
        Icone={Calendar}
      />

      <div className="pt-2 border-t">
        <p className="text-xs text-slate-500 mb-1.5 font-medium">Mover para etapa</p>
        <div className="flex gap-2">
          <Select value={novaEtapaId} onValueChange={setNovaEtapaId}>
            <SelectTrigger className="h-8 text-xs flex-1"><SelectValue placeholder="Selecionar..." /></SelectTrigger>
            <SelectContent>
              {etapasDoProduto.filter((e) => e.id !== oportunidade.etapa_id).map((e) => (
                <SelectItem key={e.id} value={e.id} className="text-xs">{e.nome}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          {novaEtapaId && (
            <Button size="sm" className="h-8 text-xs bg-[#1e3a5f] px-3" onClick={() => mover(novaEtapaId)} disabled={movendo}>
              <Check className="w-3 h-3" />
            </Button>
          )}
        </div>
        <div className="flex gap-2 mt-2">
          <Button size="sm" className="flex-1 h-7 text-xs bg-green-600 hover:bg-green-700 gap-1"
            onClick={() => { const e = etapasDoProduto.find((x) => x.tipo === 'ganho'); if (e) mover(e.id); }}>
            <CheckCircle2 className="w-3 h-3" /> Ganho
          </Button>
          <Button size="sm" className="flex-1 h-7 text-xs bg-red-600 hover:bg-red-700 gap-1"
            onClick={() => { const e = etapasDoProduto.find((x) => x.tipo === 'perdida'); if (e) mover(e.id); }}>
            <XCircle className="w-3 h-3" /> Perdido
          </Button>
        </div>
      </div>
    </CardSecao>
  );
}