import React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Check, Loader2, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import SeletorAdministradoras from "./SeletorAdministradoras";
import { PARCEIROS, formatInputMoney, parseMoney } from "./cartasHelpers";

export default function FiltrosCartasContempladas({
  credito,
  setCredito,
  parcela,
  setParcela,
  categoria,
  setCategoria,
  maxCartas,
  setMaxCartas,
  tolerancia,
  setTolerancia,
  parceiros,
  setParceiros,
  administradoras,
  setAdministradoras,
  opcoesAdministradoras,
  onBuscar,
  carregando,
}) {
  const alternarParceiro = (id) => {
    setParceiros(parceiros.includes(id) ? parceiros.filter((p) => p !== id) : [...parceiros, id]);
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3">
        <div>
          <Label className="text-xs text-slate-600">Crédito desejado</Label>
          <div className="relative mt-1">
            <span className="absolute left-3 top-2.5 text-sm text-slate-500">R$</span>
            <Input className="pl-10" value={formatInputMoney(credito)} onChange={(e) => setCredito(parseMoney(e.target.value))} placeholder="80.000,00" />
          </div>
        </div>
        <div>
          <Label className="text-xs text-slate-600">Parcela desejada</Label>
          <div className="relative mt-1">
            <span className="absolute left-3 top-2.5 text-sm text-slate-500">R$</span>
            <Input className="pl-10" value={formatInputMoney(parcela)} onChange={(e) => setParcela(parseMoney(e.target.value))} placeholder="Opcional" />
          </div>
        </div>
        <div>
          <Label className="text-xs text-slate-600">Categoria</Label>
          <Select value={categoria} onValueChange={setCategoria}>
            <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="todas">Todas</SelectItem>
              <SelectItem value="veículo">Veículos</SelectItem>
              <SelectItem value="imóvel">Imóveis</SelectItem>
              <SelectItem value="moto">Motos</SelectItem>
              <SelectItem value="serviço">Serviços</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs text-slate-600">Quantidade</Label>
          <Select value={maxCartas} onValueChange={setMaxCartas}>
            <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="1">Somente 1 carta</SelectItem>
              <SelectItem value="2">Até 2 cartas</SelectItem>
              <SelectItem value="3">Até 3 cartas</SelectItem>
              <SelectItem value="4">Até 4 cartas</SelectItem>
              <SelectItem value="5">Até 5 cartas</SelectItem>
              <SelectItem value="6">Até 6 cartas</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label className="text-xs text-slate-600">Faixa</Label>
          <Select value={tolerancia} onValueChange={setTolerancia}>
            <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="5">± 5%</SelectItem>
              <SelectItem value="10">± 10%</SelectItem>
              <SelectItem value="15">± 15%</SelectItem>
              <SelectItem value="20">± 20%</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div>
        <Label className="text-xs text-slate-600">Parceiros da consulta</Label>
        <div className="flex flex-wrap gap-2 mt-1.5">
          {PARCEIROS.map((parceiro) => {
            const ativo = parceiros.includes(parceiro.id);
            return (
              <button
                key={parceiro.id}
                type="button"
                onClick={() => alternarParceiro(parceiro.id)}
                className={cn(
                  "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors",
                  ativo
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-slate-200 bg-white text-slate-500 hover:bg-slate-50"
                )}
              >
                <span
                  className={cn(
                    "w-4 h-4 rounded border flex items-center justify-center",
                    ativo ? "bg-emerald-600 border-emerald-600 text-white" : "border-slate-300"
                  )}
                >
                  {ativo && <Check className="w-3 h-3" />}
                </span>
                {parceiro.nome}
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <Label className="text-xs text-slate-600">Bancos e administradoras</Label>
        <div className="mt-1.5">
          <SeletorAdministradoras opcoes={opcoesAdministradoras} selecionadas={administradoras} onChange={setAdministradoras} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onBuscar} disabled={carregando} className="bg-[#00a651] hover:bg-[#008f45] text-white">
          {carregando ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Search className="w-4 h-4 mr-2" />}
          Buscar melhores
        </Button>
        <p className="text-xs text-slate-500">Combinações só entre cartas da mesma administradora e do mesmo parceiro.</p>
      </div>
    </div>
  );
}