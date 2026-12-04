import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Car, Check } from 'lucide-react';
import { toast } from 'sonner';
import CardSecao from '../fin/CardSecao';
import {
  CAMBIOS,
  COMBUSTIVEIS,
  PORTAS,
  TRACOES,
  exigeTracao,
  pendenciasVeiculoSeguro,
} from '@/components/funil/seguroVeicularCampos';

const CAMPOS = {
  seg_placa: '',
  seg_ano_fabricacao: '',
  seg_marca: '',
  seg_modelo: '',
  seg_cambio: '',
  seg_portas: '',
  seg_combustivel: '',
  seg_tracao: '',
};

export default function SegVeiculoSecao({ oportunidade, onUpdate }) {
  const [form, setForm] = useState(() => {
    const inicial = { ...CAMPOS };
    Object.keys(CAMPOS).forEach((k) => {
      if (oportunidade?.[k] !== undefined && oportunidade?.[k] !== null) inicial[k] = String(oportunidade[k]);
    });
    return inicial;
  });
  const [salvando, setSalvando] = useState(false);

  const alterar = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const salvar = async () => {
    const faltando = pendenciasVeiculoSeguro(form);
    if (faltando.length) {
      toast.error(`Sem placa, informe ${faltando.join(', ')}.`);
      return;
    }
    setSalvando(true);
    try {
      await onUpdate(oportunidade.id, {
        seg_placa: String(form.seg_placa || '').toUpperCase().trim(),
        seg_ano_fabricacao: form.seg_ano_fabricacao ? Number(form.seg_ano_fabricacao) : null,
        seg_marca: String(form.seg_marca || '').trim(),
        seg_modelo: String(form.seg_modelo || '').trim(),
        seg_cambio: form.seg_cambio || null,
        seg_portas: form.seg_portas || null,
        seg_combustivel: form.seg_combustivel || null,
        seg_tracao: exigeTracao(form.seg_combustivel) ? (form.seg_tracao || null) : null,
      });
      toast.success('Dados do veículo salvos');
    } finally {
      setSalvando(false);
    }
  };

  const tracaoObrigatoria = exigeTracao(form.seg_combustivel);

  return (
    <CardSecao
      title="Veículo para a proteção"
      icon={Car}
      cor="blue"
      acao={<Button size="sm" className="h-7 text-xs bg-[#1e3a5f] gap-1" onClick={salvar} disabled={salvando}><Check className="w-3 h-3" /> Salvar</Button>}
    >
      <div>
        <Label htmlFor="seg_placa" className="text-xs">Placa do veículo</Label>
        <Input
          id="seg_placa"
          value={form.seg_placa}
          onChange={(e) => alterar('seg_placa', e.target.value.toUpperCase())}
          placeholder="ABC1D23"
          maxLength={8}
          className="h-9"
        />
        <p className="text-[11px] text-slate-500 mt-1">
          {form.seg_placa
            ? 'Com a placa informada, os dados abaixo são opcionais.'
            : 'Sem a placa, preencha os dados abaixo — são essenciais para a cotação.'}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="seg_marca" className="text-xs">Marca</Label>
          <Input id="seg_marca" value={form.seg_marca} onChange={(e) => alterar('seg_marca', e.target.value)} placeholder="Chevrolet" className="h-9" />
        </div>
        <div>
          <Label htmlFor="seg_modelo" className="text-xs">Modelo</Label>
          <Input id="seg_modelo" value={form.seg_modelo} onChange={(e) => alterar('seg_modelo', e.target.value)} placeholder="Celta" className="h-9" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="seg_ano_fabricacao" className="text-xs">Ano de fabricação</Label>
          <Input
            id="seg_ano_fabricacao"
            inputMode="numeric"
            value={form.seg_ano_fabricacao}
            onChange={(e) => alterar('seg_ano_fabricacao', e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="2018"
            className="h-9"
          />
        </div>
        <div>
          <Label className="text-xs">Câmbio</Label>
          <Select value={form.seg_cambio} onValueChange={(v) => alterar('seg_cambio', v)}>
            <SelectTrigger className="h-9"><SelectValue placeholder="Selecionar" /></SelectTrigger>
            <SelectContent>
              {CAMBIOS.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label className="text-xs">Portas</Label>
          <Select value={form.seg_portas} onValueChange={(v) => alterar('seg_portas', v)}>
            <SelectTrigger className="h-9"><SelectValue placeholder="Selecionar" /></SelectTrigger>
            <SelectContent>
              {PORTAS.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs">Combustível</Label>
          <Select value={form.seg_combustivel} onValueChange={(v) => alterar('seg_combustivel', v)}>
            <SelectTrigger className="h-9"><SelectValue placeholder="Selecionar" /></SelectTrigger>
            <SelectContent>
              {COMBUSTIVEIS.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>

      {tracaoObrigatoria && (
        <div>
          <Label className="text-xs">Tração (obrigatória para diesel)</Label>
          <Select value={form.seg_tracao} onValueChange={(v) => alterar('seg_tracao', v)}>
            <SelectTrigger className="h-9"><SelectValue placeholder="Selecionar" /></SelectTrigger>
            <SelectContent>
              {TRACOES.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
    </CardSecao>
  );
}