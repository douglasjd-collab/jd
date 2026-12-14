import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { COR_PADRAO_RESPONSAVEL, estiloCorResponsavel } from '@/components/chat/coresResponsaveis';

export default function CoresResponsaveisDialog({ empresaId, queryKey, responsaveis, onClose }) {
  const [selecionado, setSelecionado] = useState('');
  const [rascunho, setRascunho] = useState(null);
  const queryClient = useQueryClient();
  const responsavel = responsaveis.find(pessoa => pessoa.id === selecionado);
  const corSalva = responsavel?.cor || '';
  const cor = rascunho ?? corSalva;

  const salvar = useMutation({
    mutationFn: async ({ id, valor }) => {
      const { data } = await base44.functions.invoke('permissoesWhatsapp', {
        modo: 'salvar_cor_responsavel',
        empresa_id: empresaId,
        colaborador_id: id,
        cor: valor,
      });
      if (!data?.success) throw new Error(data?.error || 'Não foi possível salvar a cor.');
      return data.cor;
    },
    onSuccess: (valor, { id }) => {
      queryClient.setQueryData(queryKey, atual => atual && ({
        ...atual,
        responsaveis: atual.responsaveis.map(pessoa => pessoa.id === id ? { ...pessoa, cor: valor } : pessoa),
      }));
      queryClient.invalidateQueries({ queryKey });
      setRascunho(null);
      toast.success('Cor do responsável atualizada.');
    },
    onError: erro => toast.error(erro?.response?.data?.error || erro.message),
  });

  return (
    <Dialog open onOpenChange={aberto => !aberto && !salvar.isPending && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Cores dos responsáveis</DialogTitle>
          <DialogDescription>Escolha a cor da etiqueta que aparece na lista de conversas.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="responsavel-cor">Responsável</Label>
          <select
            id="responsavel-cor"
            className="h-9 rounded-md border bg-background px-3 text-sm"
            value={selecionado}
            disabled={salvar.isPending}
            onChange={evento => { setSelecionado(evento.target.value); setRascunho(null); }}
          >
            <option value="">Selecione um responsável</option>
            {responsaveis.map(pessoa => (
              <option key={pessoa.id} value={pessoa.id}>{pessoa.nome}{pessoa.ativo ? '' : ' (inativo)'}</option>
            ))}
          </select>
        </div>
        {responsavel && (
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-2">
              <Label htmlFor="cor-etiqueta">Cor da etiqueta</Label>
              <input
                id="cor-etiqueta"
                type="color"
                className="h-9 w-12 cursor-pointer rounded border p-1"
                value={cor || COR_PADRAO_RESPONSAVEL}
                disabled={salvar.isPending}
                onChange={evento => setRascunho(evento.target.value)}
              />
            </div>
            <span className="mb-2 max-w-full truncate rounded-full bg-green-100 px-2 py-1 text-xs font-semibold text-green-800" style={estiloCorResponsavel(cor)}>
              {responsavel.nome}
            </span>
            <Button type="button" variant="ghost" size="sm" disabled={!cor || salvar.isPending} onClick={() => setRascunho('')}>
              Usar padrão
            </Button>
          </div>
        )}
        <DialogFooter>
          <Button
            type="button"
            disabled={!responsavel || cor === corSalva || salvar.isPending}
            onClick={() => salvar.mutate({ id: responsavel.id, valor: cor })}
          >
            {salvar.isPending ? 'Salvando…' : 'Salvar cor'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
