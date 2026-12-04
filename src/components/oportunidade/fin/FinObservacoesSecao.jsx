import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Tag } from 'lucide-react';
import { toast } from 'sonner';
import CardSecao from './CardSecao';

export default function FinObservacoesSecao({ oportunidade, onUpdate }) {
  const [editando, setEditando] = useState(false);
  const [texto, setTexto] = useState(oportunidade?.observacoes || '');
  const [salvando, setSalvando] = useState(false);

  const salvar = async () => {
    setSalvando(true);
    try {
      await onUpdate(oportunidade.id, { observacoes: texto });
      setEditando(false);
      toast.success('Observações salvas');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <CardSecao
      title="Observações"
      icon={Tag}
      cor="orange"
      className="md:col-span-2 xl:col-span-3"
      acao={!editando && (
        <button onClick={() => setEditando(true)} className="text-xs text-orange-700 hover:text-orange-900 underline">Editar</button>
      )}
    >
      {editando ? (
        <div className="space-y-2">
          <Textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={4} className="text-sm" autoFocus />
          <div className="flex gap-2">
            <Button size="sm" className="h-8 bg-[#1e3a5f]" onClick={salvar} disabled={salvando}>Salvar</Button>
            <Button size="sm" variant="outline" className="h-8" onClick={() => { setTexto(oportunidade?.observacoes || ''); setEditando(false); }}>Cancelar</Button>
          </div>
        </div>
      ) : (
        <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
          {oportunidade?.observacoes || <span className="text-slate-400 italic">Nenhuma observação registrada</span>}
        </p>
      )}
    </CardSecao>
  );
}