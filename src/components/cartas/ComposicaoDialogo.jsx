import React from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Copy, Share2 } from "lucide-react";
import { toast } from "sonner";
import IdentidadeAdministradora from "./IdentidadeAdministradora";
import { moneyBR, montarTextoProposta, parceiroInfo } from "./cartasHelpers";

export default function ComposicaoDialogo({ resultado, onClose }) {
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(montarTextoProposta(resultado));
      toast.success("Proposta copiada. Agora é só colar no WhatsApp.");
    } catch {
      toast.error("Não foi possível copiar a proposta.");
    }
  };

  const compartilhar = async () => {
    const text = montarTextoProposta(resultado);
    if (navigator.share) {
      try {
        await navigator.share({ title: "Carta contemplada", text });
        return;
      } catch (error) {
        if (error?.name === "AbortError") return;
      }
    }
    await copiar();
  };

  return (
    <Dialog open={!!resultado} onOpenChange={(aberto) => !aberto && onClose()}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Composição da opção</DialogTitle>
        </DialogHeader>

        {resultado && (
          <div className="space-y-4">
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={copiar}>
                <Copy className="w-4 h-4 mr-2" />
                Copiar proposta
              </Button>
              <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={compartilhar}>
                <Share2 className="w-4 h-4 mr-2" />
                Compartilhar
              </Button>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 rounded-xl p-4">
              <div>
                <p className="text-xs text-slate-500">Crédito</p>
                <p className="font-bold">{moneyBR(resultado.valor_credito)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Entrada</p>
                <p className="font-bold">{moneyBR(resultado.entrada)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Parcela total</p>
                <p className="font-bold">{moneyBR(resultado.valor_parcela)}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Saldo devedor total</p>
                <p className="font-bold">{moneyBR(resultado.saldo_devedor)}</p>
              </div>
            </div>

            {resultado.cartas.map((carta, index) => {
              const parceiro = parceiroInfo(carta.fornecedor);
              return (
                <div key={carta.id} className="border rounded-xl p-4">
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="min-w-0">
                      <div className="font-bold flex items-center gap-2">
                        <IdentidadeAdministradora nome={carta.administradora} imagem={carta.administradora_img} size="xs" />
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        Carta {index + 1} • Código {carta.codigo} • {parceiro.nome}
                      </p>
                    </div>
                    <Badge className={carta.status === "disponivel" ? "bg-emerald-600" : "bg-amber-600"}>{carta.status}</Badge>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-sm">
                    <div>
                      <span className="text-slate-500">Crédito</span>
                      <p className="font-semibold">{moneyBR(carta.valor_credito)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">Entrada</span>
                      <p className="font-semibold">{moneyBR(carta.entrada)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">Parcela</span>
                      <p className="font-semibold">{moneyBR(carta.valor_parcela)}</p>
                    </div>
                    <div>
                      <span className="text-slate-500">Prazo</span>
                      <p className="font-semibold">{carta.parcelas} meses</p>
                    </div>
                    <div>
                      <span className="text-slate-500">Saldo devedor</span>
                      <p className="font-semibold">{moneyBR(carta.saldo_devedor)}</p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}