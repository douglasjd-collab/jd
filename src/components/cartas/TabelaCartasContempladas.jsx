import React from "react";
import { Button } from "@/components/ui/button";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import IdentidadeAdministradora from "./IdentidadeAdministradora";
import { moneyBR, parceiroInfo } from "./cartasHelpers";

export default function TabelaCartasContempladas({ resultados, total, avisoVazio, onAbrir, onAtualizar }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-100">
        <div>
          <p className="font-semibold text-[#0b4f43]">Resultados</p>
          <p className="text-xs text-slate-500">{total} combinações encontradas</p>
        </div>
        <Button variant="ghost" size="sm" onClick={onAtualizar}>
          <RefreshCw className="w-4 h-4 mr-1" />
          Atualizar
        </Button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-100">
            <tr className="text-left text-[11px] uppercase tracking-wide text-slate-500">
              <th className="p-3 font-medium">Administradora</th>
              <th className="p-3 font-medium">Parceiro</th>
              <th className="p-3 font-medium">Composição</th>
              <th className="p-3 font-medium">Crédito</th>
              <th className="p-3 font-medium">Entrada</th>
              <th className="p-3 font-medium">Parcela</th>
              <th className="p-3 font-medium">Prazo</th>
              <th className="p-3 font-medium whitespace-nowrap">Saldo devedor</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {!resultados.length ? (
              <tr>
                <td colSpan={9} className="p-8 text-center text-slate-500">{avisoVazio}</td>
              </tr>
            ) : (
              resultados.map((resultado) => {
                const parceiro = parceiroInfo(resultado.fornecedor || resultado.cartas?.[0]?.fornecedor);
                return (
                  <tr key={resultado.id} className="border-b border-slate-100 last:border-0 hover:bg-emerald-50/30">
                    <td className="p-3 font-medium text-slate-800">
                      <IdentidadeAdministradora
                        nome={resultado.administradora}
                        imagem={resultado.cartas?.[0]?.administradora_img}
                        size="xs"
                      />
                    </td>
                    <td className="p-3">
                      <span className={cn("rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap", parceiro.pill)}>
                        {parceiro.nome}
                      </span>
                    </td>
                    <td className="p-3 text-slate-600 whitespace-nowrap">
                      {resultado.quantidade_cartas} {resultado.quantidade_cartas === 1 ? "carta" : "cartas"}
                    </td>
                    <td className="p-3 font-semibold text-slate-800 whitespace-nowrap">{moneyBR(resultado.valor_credito)}</td>
                    <td className="p-3 text-slate-700 whitespace-nowrap">{moneyBR(resultado.entrada)}</td>
                    <td className="p-3 text-slate-700 whitespace-nowrap">{moneyBR(resultado.valor_parcela)}</td>
                    <td className="p-3 text-slate-600 whitespace-nowrap">{resultado.parcelas || "—"} meses</td>
                    <td className="p-3 font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                      {resultado.saldo_devedor == null ? "—" : moneyBR(resultado.saldo_devedor)}
                    </td>
                    <td className="p-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        className="border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                        onClick={() => onAbrir(resultado)}
                      >
                        Detalhes
                      </Button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <p className="px-4 py-2 text-[11px] text-slate-500 border-t border-slate-100">
        Junções da mesma administradora e do mesmo parceiro.
      </p>
    </div>
  );
}