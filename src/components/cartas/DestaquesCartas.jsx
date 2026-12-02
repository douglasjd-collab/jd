import React from "react";
import { Banknote, CalendarClock, Calculator, Target } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import IdentidadeAdministradora from "./IdentidadeAdministradora";
import { moneyBR, parceiroInfo } from "./cartasHelpers";

function CartaoDestaque({ icon: Icon, titulo, resultado, valor, subtitulo, onOpen }) {
  const carta = resultado?.cartas?.[0] || {};
  const parceiro = parceiroInfo(resultado?.fornecedor || carta.fornecedor);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-col">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
          <Icon className="w-4 h-4" />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[#0b4f43]">{titulo}</p>
          {resultado ? (
            <div className="flex items-center gap-1.5 mt-1 text-xs text-slate-600 min-w-0">
              <IdentidadeAdministradora nome={resultado.administradora} imagem={carta.administradora_img} size="xs" />
              <span className={cn("shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-medium", parceiro.pill)}>
                via {parceiro.nome}
              </span>
            </div>
          ) : (
            <p className="text-xs text-slate-400 mt-1">Sem opção nesse critério.</p>
          )}
        </div>
      </div>

      {resultado && (
        <>
          <p className="text-2xl font-bold text-emerald-600 mt-3">{valor}</p>
          <p className="text-xs text-slate-500">{subtitulo}</p>
          <Button
            variant="outline"
            size="sm"
            className="w-full mt-3 border-emerald-200 text-emerald-700 hover:bg-emerald-50"
            onClick={() => onOpen(resultado)}
          >
            Ver composição
          </Button>
        </>
      )}
    </div>
  );
}

export default function DestaquesCartas({ recomendacoes, parcelaDesejada, onOpen }) {
  const proxima = recomendacoes?.parcela_mais_proxima;

  return (
    <div className={cn("grid grid-cols-1 md:grid-cols-2 gap-3", proxima ? "xl:grid-cols-4" : "xl:grid-cols-3")}>
      {proxima && (
        <CartaoDestaque
          icon={Target}
          titulo="Parcela mais próxima"
          resultado={proxima}
          valor={moneyBR(proxima.valor_parcela)}
          subtitulo={`Parcela desejada ${moneyBR(parcelaDesejada)}`}
          onOpen={onOpen}
        />
      )}
      <CartaoDestaque
        icon={Banknote}
        titulo="Menor entrada"
        resultado={recomendacoes?.menor_entrada}
        valor={moneyBR(recomendacoes?.menor_entrada?.entrada)}
        subtitulo={`Crédito ${moneyBR(recomendacoes?.menor_entrada?.valor_credito)}`}
        onOpen={onOpen}
      />
      <CartaoDestaque
        icon={CalendarClock}
        titulo="Menor parcela"
        resultado={recomendacoes?.menor_parcela}
        valor={moneyBR(recomendacoes?.menor_parcela?.valor_parcela)}
        subtitulo={`${recomendacoes?.menor_parcela?.parcelas || "—"} meses`}
        onOpen={onOpen}
      />
      <CartaoDestaque
        icon={Calculator}
        titulo="Menor saldo + entrada"
        resultado={recomendacoes?.menor_taxa}
        valor={moneyBR(recomendacoes?.menor_taxa?.saldo_devedor)}
        subtitulo={`Entrada ${moneyBR(recomendacoes?.menor_taxa?.entrada)}`}
        onOpen={onOpen}
      />
    </div>
  );
}