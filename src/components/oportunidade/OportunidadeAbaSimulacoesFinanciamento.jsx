import React, { useState } from 'react';
import { base44 } from '@/api/base44Client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2, Plus, Landmark, Calculator } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { formatarBRL, paraNumero } from '@/components/funil/financiamentoCampos';

const RESULTADOS = {
  pendente: { label: 'Pendente', classe: 'bg-slate-100 text-slate-600' },
  aprovado: { label: 'Aprovado', classe: 'bg-emerald-100 text-emerald-700' },
  contraproposta: { label: 'Contraproposta', classe: 'bg-amber-100 text-amber-700' },
  reprovado: { label: 'Reprovado', classe: 'bg-red-100 text-red-700' },
  expirado: { label: 'Expirado', classe: 'bg-slate-100 text-slate-500' },
};

const hoje = () => new Date().toISOString().slice(0, 10);

const FORM_VAZIO = {
  banco: '', valor_aprovado: '', entrada_exigida: '', prazo_meses: '',
  parcela: '', juros: '', cet: '', data_simulacao: hoje(), validade: '',
  resultado: 'pendente', observacoes: '',
};

function CampoValor({ id, label, valor, onChange }) {
  return (
    <div>
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input
        id={id}
        inputMode="numeric"
        value={valor ? paraNumero(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : ''}
        placeholder="0,00"
        onChange={(e) => {
          const digitos = e.target.value.replace(/\D/g, '');
          onChange(digitos ? Number(digitos) / 100 : '');
        }}
        className="h-9"
      />
    </div>
  );
}

export default function OportunidadeAbaSimulacoesFinanciamento({ oportunidade, currentUser }) {
  const queryClient = useQueryClient();
  const [aberto, setAberto] = useState(false);
  const [form, setForm] = useState(FORM_VAZIO);
  const [salvando, setSalvando] = useState(false);

  const { data: simulacoes = [], isLoading } = useQuery({
    queryKey: ['simulacoes-financiamento', oportunidade?.id],
    queryFn: () => base44.entities.SimulacaoFinanciamento.filter(
      { oportunidade_id: oportunidade.id }, '-data_simulacao', 100
    ),
    enabled: !!oportunidade?.id,
  });

  const salvar = async () => {
    if (!form.banco.trim()) { toast.error('Informe o banco.'); return; }
    setSalvando(true);
    try {
      await base44.entities.SimulacaoFinanciamento.create({
        empresa_id: oportunidade.empresa_id,
        oportunidade_id: oportunidade.id,
        banco: form.banco.trim(),
        valor_aprovado: paraNumero(form.valor_aprovado),
        entrada_exigida: paraNumero(form.entrada_exigida),
        prazo_meses: form.prazo_meses ? Number(form.prazo_meses) : null,
        parcela: paraNumero(form.parcela),
        juros: form.juros ? paraNumero(form.juros) : null,
        cet: form.cet ? paraNumero(form.cet) : null,
        data_simulacao: form.data_simulacao || hoje(),
        validade: form.validade || null,
        resultado: form.resultado,
        observacoes: form.observacoes,
        criado_por_id: currentUser?.id || '',
        criado_por_nome: currentUser?.nome_perfil || currentUser?.full_name || '',
      });
      queryClient.invalidateQueries({ queryKey: ['simulacoes-financiamento', oportunidade.id] });
      toast.success('Simulação registrada');
      setForm(FORM_VAZIO);
      setAberto(false);
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="p-4 space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-slate-700 flex items-center gap-2">
          <Calculator className="w-4 h-4 text-blue-600" /> Histórico de simulações
        </p>
        <Button size="sm" className="h-8 gap-1.5 bg-[#1e3a5f]" onClick={() => setAberto(true)}>
          <Plus className="w-3.5 h-3.5" /> Nova simulação
        </Button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-slate-400" /></div>
      ) : simulacoes.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12 text-center px-6">
          <div className="w-14 h-14 rounded-full bg-slate-100 flex items-center justify-center mb-3">
            <Calculator className="w-7 h-7 text-slate-400" />
          </div>
          <p className="text-slate-600 font-medium">Nenhuma simulação registrada</p>
          <p className="text-sm text-slate-400 mt-1">Registre cada banco simulado para acompanhar aprovações, prazos e validade.</p>
        </div>
      ) : (
        simulacoes.map((s) => {
          const badge = RESULTADOS[s.resultado] || RESULTADOS.pendente;
          const validadeVencida = s.validade && s.validade < hoje();
          return (
            <div key={s.id} className="border border-slate-200 rounded-xl p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <Landmark className="w-4 h-4 text-blue-600 flex-shrink-0" />
                  <span className="font-semibold text-slate-900 truncate">{s.banco}</span>
                  <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badge.classe}`}>{badge.label}</span>
                </div>
                <div className="text-right flex-shrink-0">
                  <p className="text-sm font-bold text-slate-800">{formatarBRL(s.valor_aprovado)}</p>
                  <p className="text-[11px] text-slate-400">aprovado</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm mt-2">
                {s.entrada_exigida > 0 && <div className="text-slate-500">Entrada: <span className="font-semibold text-slate-800">{formatarBRL(s.entrada_exigida)}</span></div>}
                {s.prazo_meses > 0 && <div className="text-slate-500">Prazo: <span className="font-semibold text-slate-800">{s.prazo_meses} meses</span></div>}
                {s.parcela > 0 && <div className="text-slate-500">Parcela: <span className="font-semibold text-slate-800">{formatarBRL(s.parcela)}</span></div>}
                {s.juros > 0 && <div className="text-slate-500">Juros: <span className="font-semibold text-slate-800">{s.juros}% a.m.</span></div>}
                {s.cet > 0 && <div className="text-slate-500">CET: <span className="font-semibold text-slate-800">{s.cet}% a.a.</span></div>}
                {s.validade && (
                  <div className={validadeVencida ? 'text-red-600' : 'text-slate-500'}>
                    Validade: <span className="font-semibold">{format(new Date(`${s.validade}T12:00:00`), 'dd/MM/yyyy')}</span>
                  </div>
                )}
              </div>

              {s.observacoes && <p className="text-xs text-slate-600 mt-2 whitespace-pre-wrap">{s.observacoes}</p>}
              <p className="text-[11px] text-slate-400 mt-2">
                {s.data_simulacao ? format(new Date(`${s.data_simulacao}T12:00:00`), 'dd/MM/yyyy') : ''}
                {s.criado_por_nome ? ` • ${s.criado_por_nome}` : ''}
              </p>
            </div>
          );
        })
      )}

      <Dialog open={aberto} onOpenChange={setAberto}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>Nova simulação</DialogTitle></DialogHeader>
          <div className="space-y-3">
            <div>
              <Label htmlFor="banco" className="text-xs">Banco / financeira *</Label>
              <Input id="banco" value={form.banco} onChange={(e) => setForm({ ...form, banco: e.target.value })} placeholder="Ex: Santander" className="h-9" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <CampoValor id="valor_aprovado" label="Valor aprovado (R$)" valor={form.valor_aprovado} onChange={(v) => setForm({ ...form, valor_aprovado: v })} />
              <CampoValor id="entrada_exigida" label="Entrada exigida (R$)" valor={form.entrada_exigida} onChange={(v) => setForm({ ...form, entrada_exigida: v })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="prazo" className="text-xs">Prazo (meses)</Label>
                <Input id="prazo" inputMode="numeric" value={form.prazo_meses} onChange={(e) => setForm({ ...form, prazo_meses: e.target.value.replace(/\D/g, '').slice(0, 3) })} className="h-9" />
              </div>
              <CampoValor id="parcela" label="Parcela (R$)" valor={form.parcela} onChange={(v) => setForm({ ...form, parcela: v })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="juros" className="text-xs">Juros (% a.m.)</Label>
                <Input id="juros" inputMode="decimal" value={form.juros} onChange={(e) => setForm({ ...form, juros: e.target.value.replace(/[^\d.,]/g, '') })} className="h-9" />
              </div>
              <div>
                <Label htmlFor="cet" className="text-xs">CET (% a.a.)</Label>
                <Input id="cet" inputMode="decimal" value={form.cet} onChange={(e) => setForm({ ...form, cet: e.target.value.replace(/[^\d.,]/g, '') })} className="h-9" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="data_simulacao" className="text-xs">Data da simulação</Label>
                <Input id="data_simulacao" type="date" value={form.data_simulacao} onChange={(e) => setForm({ ...form, data_simulacao: e.target.value })} className="h-9" />
              </div>
              <div>
                <Label htmlFor="validade" className="text-xs">Validade</Label>
                <Input id="validade" type="date" value={form.validade} onChange={(e) => setForm({ ...form, validade: e.target.value })} className="h-9" />
              </div>
            </div>
            <div>
              <Label className="text-xs">Resultado</Label>
              <Select value={form.resultado} onValueChange={(v) => setForm({ ...form, resultado: v })}>
                <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(RESULTADOS).map(([valor, cfg]) => (
                    <SelectItem key={valor} value={valor}>{cfg.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="obs_sim" className="text-xs">Observações</Label>
              <Textarea id="obs_sim" rows={2} value={form.observacoes} onChange={(e) => setForm({ ...form, observacoes: e.target.value })} className="text-sm" />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setAberto(false)}>Cancelar</Button>
              <Button className="bg-[#1e3a5f]" onClick={salvar} disabled={salvando}>Salvar simulação</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}