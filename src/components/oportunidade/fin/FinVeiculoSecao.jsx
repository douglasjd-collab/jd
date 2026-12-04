import React, { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Car, Check } from 'lucide-react';
import { toast } from 'sonner';
import CardSecao from './CardSecao';
import { formatarBRL, paraNumero, valorOportunidade } from '@/components/funil/financiamentoCampos';

const CAMPOS = {
  fin_operacao: 'financiamento',
  fin_categoria: 'carro',
  fin_placa: '',
  fin_marca: '',
  fin_modelo: '',
  fin_ano_fabricacao: '',
  fin_ano_modelo: '',
  fin_versao: '',
  fin_valor_veiculo: '',
  fin_valor_entrada: '',
  fin_credito_pretendido: '',
};

function valorInput(n) {
  if (n === '' || n === null || n === undefined) return '';
  const numero = paraNumero(n);
  return numero ? numero.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
}

function CampoMoeda({ id, label, value, onChange, placeholder = '0,00' }) {
  return (
    <div>
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input
        id={id}
        inputMode="numeric"
        value={valorInput(value)}
        placeholder={placeholder}
        onChange={(e) => {
          const digitos = e.target.value.replace(/\D/g, '');
          onChange(digitos ? Number(digitos) / 100 : '');
        }}
        className="h-9"
      />
    </div>
  );
}

export default function FinVeiculoSecao({ oportunidade, onUpdate }) {
  const [form, setForm] = useState(() => {
    const inicial = { ...CAMPOS };
    Object.keys(CAMPOS).forEach((k) => {
      if (oportunidade?.[k] !== undefined && oportunidade?.[k] !== null) inicial[k] = oportunidade[k];
    });
    return inicial;
  });
  const [salvando, setSalvando] = useState(false);

  const egv = form.fin_operacao === 'egv';
  const valorOportunidadeCalculado = useMemo(
    () => valorOportunidade({ ...form, fin_valor_veiculo: paraNumero(form.fin_valor_veiculo), fin_valor_entrada: paraNumero(form.fin_valor_entrada), fin_credito_pretendido: paraNumero(form.fin_credito_pretendido) }),
    [form]
  );

  const alterar = (campo, valor) => setForm((f) => ({ ...f, [campo]: valor }));

  const salvar = async () => {
    const veiculo = paraNumero(form.fin_valor_veiculo);
    const entrada = paraNumero(form.fin_valor_entrada);
    if (entrada < 0) { toast.error('A entrada não pode ser negativa.'); return; }
    if (veiculo > 0 && entrada > veiculo) { toast.error('A entrada não pode ser maior que o valor do veículo.'); return; }
    if (egv && paraNumero(form.fin_credito_pretendido) <= 0) { toast.error('Informe o crédito pretendido da EGV.'); return; }

    setSalvando(true);
    try {
      await onUpdate(oportunidade.id, {
        ...form,
        fin_ano_fabricacao: form.fin_ano_fabricacao ? Number(form.fin_ano_fabricacao) : null,
        fin_ano_modelo: form.fin_ano_modelo ? Number(form.fin_ano_modelo) : null,
        fin_placa: String(form.fin_placa || '').toUpperCase(),
        fin_valor_veiculo: veiculo,
        fin_valor_entrada: entrada,
        fin_credito_pretendido: paraNumero(form.fin_credito_pretendido),
        fin_valor_oportunidade: valorOportunidadeCalculado,
        valor_estimado: valorOportunidadeCalculado,
      });
      toast.success('Dados do veículo salvos');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <CardSecao
      title="Veículo e operação"
      icon={Car}
      cor="blue"
      acao={<Button size="sm" className="h-7 text-xs bg-[#1e3a5f] gap-1" onClick={salvar} disabled={salvando}><Check className="w-3 h-3" /> Salvar</Button>}
    >
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label className="text-xs">Operação</Label>
          <Select value={form.fin_operacao} onValueChange={(v) => alterar('fin_operacao', v)}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="financiamento">Financiamento</SelectItem>
              <SelectItem value="egv">EGV (garantia de veículo)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs">Categoria</Label>
          <Select value={form.fin_categoria} onValueChange={(v) => alterar('fin_categoria', v)}>
            <SelectTrigger className="h-9"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="carro">Carro</SelectItem>
              <SelectItem value="moto">Moto</SelectItem>
              <SelectItem value="caminhao">Caminhão</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="fin_placa" className="text-xs">Placa (opcional)</Label>
          <Input id="fin_placa" value={form.fin_placa} onChange={(e) => alterar('fin_placa', e.target.value.toUpperCase())} placeholder="ABC1D23" maxLength={8} className="h-9" />
        </div>
        <div>
          <Label htmlFor="fin_marca" className="text-xs">Marca</Label>
          <Input id="fin_marca" value={form.fin_marca} onChange={(e) => alterar('fin_marca', e.target.value)} placeholder="Volkswagen" className="h-9" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="fin_modelo" className="text-xs">Modelo</Label>
          <Input id="fin_modelo" value={form.fin_modelo} onChange={(e) => alterar('fin_modelo', e.target.value)} placeholder="Polo" className="h-9" />
        </div>
        <div>
          <Label htmlFor="fin_versao" className="text-xs">Versão (opcional)</Label>
          <Input id="fin_versao" value={form.fin_versao} onChange={(e) => alterar('fin_versao', e.target.value)} placeholder="Highline" className="h-9" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="fin_ano_fabricacao" className="text-xs">Ano fabricação</Label>
          <Input id="fin_ano_fabricacao" inputMode="numeric" value={form.fin_ano_fabricacao} onChange={(e) => alterar('fin_ano_fabricacao', e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="2020" className="h-9" />
        </div>
        <div>
          <Label htmlFor="fin_ano_modelo" className="text-xs">Ano modelo (opcional)</Label>
          <Input id="fin_ano_modelo" inputMode="numeric" value={form.fin_ano_modelo} onChange={(e) => alterar('fin_ano_modelo', e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="2021" className="h-9" />
        </div>
      </div>

      <CampoMoeda id="fin_valor_veiculo" label="Valor do veículo (R$)" value={form.fin_valor_veiculo} onChange={(v) => alterar('fin_valor_veiculo', v)} />

      {egv ? (
        <CampoMoeda id="fin_credito_pretendido" label="Crédito pretendido (R$)" value={form.fin_credito_pretendido} onChange={(v) => alterar('fin_credito_pretendido', v)} />
      ) : (
        <CampoMoeda id="fin_valor_entrada" label="Entrada (R$)" value={form.fin_valor_entrada} onChange={(v) => alterar('fin_valor_entrada', v)} />
      )}

      <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2">
        <p className="text-[11px] text-emerald-700 font-medium uppercase tracking-wide">Valor da oportunidade</p>
        <p className="text-lg font-bold text-emerald-800">{formatarBRL(valorOportunidadeCalculado)}</p>
        <p className="text-[11px] text-emerald-700">
          {egv ? 'Crédito pretendido na EGV.' : 'Valor do veículo menos a entrada.'}
        </p>
      </div>
    </CardSecao>
  );
}