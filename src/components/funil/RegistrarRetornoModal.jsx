import React, { useEffect, useMemo, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { toast } from 'sonner';
import { deInputBrasilia, paraInputBrasilia } from './financiamentoCampos';

const RESULTADOS = [
  { valor: 'contato_realizado', label: 'Contato realizado' },
  { valor: 'sem_resposta', label: 'Sem resposta' },
  { valor: 'negociacao', label: 'Em negociação' },
  { valor: 'proposta_enviada', label: 'Proposta enviada' },
  { valor: 'documentacao_pendente', label: 'Documentação pendente' },
  { valor: 'credito_aprovado', label: 'Crédito aprovado' },
  { valor: 'credito_reprovado', label: 'Crédito reprovado' },
  { valor: 'outro', label: 'Outro' },
];

const SUGESTOES = {
  credito_aprovado: /cr[eé]dito aprovado/i,
  credito_reprovado: /reprovad/i,
  documentacao_pendente: /aguardando document/i,
  negociacao: /em negocia/i,
  proposta_enviada: /em negocia|proposta/i,
  sem_resposta: /follow/i,
};

const diaBrasilia = (iso) =>
  iso ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso)) : '';

export default function RegistrarRetornoModal({ open, onOpenChange, oportunidade, etapas = [], currentUser, onSaved }) {
  const queryClient = useQueryClient();
  const [resultado, setResultado] = useState('contato_realizado');
  const [observacoes, setObservacoes] = useState('');
  const [proximo, setProximo] = useState('');
  const [etapaId, setEtapaId] = useState('');
  const [salvando, setSalvando] = useState(false);

  const etapasDoProduto = useMemo(
    () => etapas
      .filter((e) => !oportunidade?.produto || e.produto === oportunidade.produto)
      .sort((a, b) => (a.ordem || 0) - (b.ordem || 0)),
    [etapas, oportunidade?.produto]
  );

  useEffect(() => {
    if (!open) return;
    setResultado('contato_realizado');
    setObservacoes('');
    setProximo('');
    setEtapaId('');
  }, [open, oportunidade?.id]);

  const escolherResultado = (valor) => {
    setResultado(valor);
    const regex = SUGESTOES[valor];
    const sugestao = regex ? etapasDoProduto.find((e) => regex.test(e.nome || '')) : null;
    setEtapaId(sugestao?.id || '');
  };

  const salvar = async () => {
    const isoProximo = proximo ? deInputBrasilia(proximo) : '';
    if (proximo && !isoProximo) { toast.error('Data do próximo retorno inválida.'); return; }
    setSalvando(true);
    try {
      const agora = new Date().toISOString();
      const etapaNova = etapasDoProduto.find((e) => e.id === etapaId);
      const mudouEtapa = !!etapaNova && etapaNova.id !== oportunidade.etapa_id;

      await base44.entities.RetornoOportunidade.create({
        empresa_id: oportunidade.empresa_id,
        oportunidade_id: oportunidade.id,
        autor_id: currentUser?.id || '',
        autor_nome: currentUser?.nome_perfil || currentUser?.full_name || '',
        data_retorno: agora,
        resultado,
        observacoes,
        proximo_prazo: isoProximo || null,
        etapa_sugerida_id: etapaNova?.id || '',
        etapa_sugerida_nome: etapaNova?.nome || '',
        etapa_aplicada: mudouEtapa,
      });

      const dados = {
        ultimo_retorno_em: agora,
        ultimo_retorno_resultado: resultado,
        data_ultima_movimentacao: agora,
        proximo_retorno_em: isoProximo || null,
        data_fechamento_prevista: isoProximo ? diaBrasilia(isoProximo) : null,
      };
      if (mudouEtapa) {
        dados.etapa_id = etapaNova.id;
        dados.etapa_nome = etapaNova.nome;
        dados.status = etapaNova.tipo === 'ganho' ? 'ganha' : etapaNova.tipo === 'perdida' ? 'perdida' : 'aberta';
      }
      await base44.entities.Oportunidade.update(oportunidade.id, dados);

      if (mudouEtapa) {
        await base44.entities.MovimentacaoFunil.create({
          oportunidade_id: oportunidade.id,
          etapa_origem_id: oportunidade.etapa_id,
          etapa_origem_nome: oportunidade.etapa_nome || '',
          etapa_destino_id: etapaNova.id,
          etapa_destino_nome: etapaNova.nome || '',
          usuario_id: currentUser?.id,
          usuario_nome: currentUser?.nome_perfil || currentUser?.full_name,
        });
      }

      // Encerra a pendência compartilhada do contato.
      await base44.entities.AlertaFunilContato.updateMany(
        { oportunidade_id: oportunidade.id, status: 'ativo' },
        { $set: { status: 'encerrado', lido: true } }
      ).catch(() => {});

      queryClient.invalidateQueries({ queryKey: ['oportunidades'] });
      queryClient.invalidateQueries({ queryKey: ['oportunidade', oportunidade.id] });
      queryClient.invalidateQueries({ queryKey: ['retornos-oportunidade', oportunidade.id] });
      toast.success('Retorno registrado');
      onSaved?.();
      onOpenChange(false);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Registrar retorno</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <p className="text-xs text-slate-500">
            {oportunidade?.cliente_nome || oportunidade?.titulo}
          </p>

          <div>
            <Label className="text-xs">Resultado do contato</Label>
            <Select value={resultado} onValueChange={escolherResultado}>
              <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
              <SelectContent>
                {RESULTADOS.map((r) => <SelectItem key={r.valor} value={r.valor}>{r.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div>
            <Label htmlFor="retorno_obs" className="text-xs">Observações</Label>
            <Textarea id="retorno_obs" rows={3} value={observacoes} onChange={(e) => setObservacoes(e.target.value)} className="text-sm" />
          </div>

          <div>
            <Label htmlFor="retorno_proximo" className="text-xs">Próximo retorno (Brasília)</Label>
            <Input
              id="retorno_proximo"
              type="datetime-local"
              value={proximo}
              onChange={(e) => setProximo(e.target.value)}
              className="h-9 text-xs"
            />
            {oportunidade?.proximo_retorno_em && (
              <button
                type="button"
                className="text-[11px] text-blue-600 hover:underline mt-1"
                onClick={() => setProximo(paraInputBrasilia(oportunidade.proximo_retorno_em))}
              >
                Manter o prazo atual
              </button>
            )}
          </div>

          <div>
            <Label className="text-xs">Sugerir etapa</Label>
            <Select value={etapaId || 'manter'} onValueChange={(v) => setEtapaId(v === 'manter' ? '' : v)}>
              <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="manter">Manter etapa atual</SelectItem>
                {etapasDoProduto.filter((e) => e.id !== oportunidade?.etapa_id).map((e) => (
                  <SelectItem key={e.id} value={e.id}>{e.nome}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
            <Button className="bg-[#1e3a5f]" onClick={salvar} disabled={salvando}>Salvar retorno</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}