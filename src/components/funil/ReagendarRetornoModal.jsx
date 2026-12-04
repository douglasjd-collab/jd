import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { deInputBrasilia, formatarRetorno, paraInputBrasilia } from './financiamentoCampos';

export default function ReagendarRetornoModal({ open, onOpenChange, oportunidade, onSaved }) {
  const queryClient = useQueryClient();
  const [valor, setValor] = useState('');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (open) setValor(paraInputBrasilia(oportunidade?.proximo_retorno_em));
  }, [open, oportunidade?.id, oportunidade?.proximo_retorno_em]);

  const salvar = async () => {
    const iso = deInputBrasilia(valor);
    if (!iso) { toast.error('Informe a nova data e hora do retorno.'); return; }
    setSalvando(true);
    try {
      const dia = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
      await base44.entities.Oportunidade.update(oportunidade.id, {
        proximo_retorno_em: iso,
        data_fechamento_prevista: dia,
      });
      queryClient.invalidateQueries({ queryKey: ['oportunidades'] });
      queryClient.invalidateQueries({ queryKey: ['oportunidade', oportunidade.id] });
      toast.success('Retorno reagendado');
      onSaved?.();
      onOpenChange(false);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Reagendar retorno</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-slate-500">{oportunidade?.cliente_nome || oportunidade?.titulo}</p>
          {oportunidade?.proximo_retorno_em && (
            <p className="text-[11px] text-slate-500">Hoje: {formatarRetorno(oportunidade.proximo_retorno_em)}</p>
          )}
          <div>
            <Label htmlFor="reagendar" className="text-xs">Novo retorno (Brasília)</Label>
            <Input id="reagendar" type="datetime-local" value={valor} onChange={(e) => setValor(e.target.value)} className="h-9 text-xs" />
          </div>
          <p className="text-[11px] text-slate-500">
            Ao mudar o prazo, os avisos pendentes do prazo anterior são cancelados e os responsáveis passam a ser avisados no novo horário.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button className="bg-[#1e3a5f]" onClick={salvar} disabled={salvando}>Salvar</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}