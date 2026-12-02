import React, { useMemo, useState } from "react";
import { base44 } from "@/api/base44Client";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, ExternalLink, WalletCards } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import FiltrosCartasContempladas from "@/components/cartas/FiltrosCartasContempladas";
import DestaquesCartas from "@/components/cartas/DestaquesCartas";
import TabelaCartasContempladas from "@/components/cartas/TabelaCartasContempladas";
import ComposicaoDialogo from "@/components/cartas/ComposicaoDialogo";
import { PARCEIROS } from "@/components/cartas/cartasHelpers";

const ABAS = [
  { id: "contemplados", nome: "Contempladas" },
  { id: "desagios", nome: "Deságios" },
];

export default function CartasContempladas() {
  const [credito, setCredito] = useState(80000);
  const [parcela, setParcela] = useState(0);
  const [categoria, setCategoria] = useState("todas");
  const [maxCartas, setMaxCartas] = useState("3");
  const [tolerancia, setTolerancia] = useState("10");
  const [tipo, setTipo] = useState("contemplados");
  const [parceiros, setParceiros] = useState(PARCEIROS.map((p) => p.id));
  const [administradoras, setAdministradoras] = useState([]);
  const [data, setData] = useState(null);
  const [selecionada, setSelecionada] = useState(null);

  const busca = useMutation({
    mutationFn: async () => {
      const res = await base44.functions.invoke("buscarCartasContempladas", {
        credito_desejado: Number(credito || 0),
        parcela_desejada: Number(parcela || 0),
        categoria,
        max_cartas: Number(maxCartas),
        tolerancia_percentual: Number(tolerancia),
        tipo,
        parceiros,
        administradoras,
      });
      return res.data;
    },
    onSuccess: (r) => {
      if (!r?.ok) return toast.error(r?.error || "Não foi possível consultar as cartas");
      setData(r);
      const falhas = (r.fontes || []).filter((f) => f.status === "erro" || f.status === "pendente");
      if (falhas.length) toast.warning("Consulta incompleta: " + falhas.map((f) => f.nome).join(", ") + ".");
      else if (!r.total_combinacoes) toast.info("Nenhuma carta disponível nas fontes consultadas dentro da faixa escolhida.");
    },
    onError: (e) => toast.error(e?.response?.data?.error || e?.message || "Erro ao consultar cartas"),
  });

  const resultados = useMemo(() => data?.resultados || [], [data]);
  const opcoesAdministradoras = data?.administradoras_disponiveis || [];
  const fontesComFalha = (data?.fontes || []).filter((f) => f.status === "erro" || f.status === "pendente");

  const buscar = () => {
    if (!credito || Number(credito) <= 0) return toast.error("Informe o crédito desejado");
    if (!parceiros.length) return toast.error("Selecione ao menos um parceiro da consulta");
    busca.mutate();
  };

  const avisoVazio = data?.consulta_parcial
    ? "Consulta incompleta: uma ou mais fontes não puderam ser consultadas. Confira os avisos acima antes de concluir que não há crédito disponível."
    : "Nenhuma combinação encontrada nessa faixa de crédito. Ajuste o crédito desejado ou amplie a faixa.";

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-[#0b4f43]">Cartas contempladas</h1>

      <div className="flex items-center justify-between gap-3 border-b border-slate-200">
        <div className="flex gap-6">
          {ABAS.map((aba) => (
            <button
              key={aba.id}
              type="button"
              onClick={() => setTipo(aba.id)}
              className={cn(
                "pb-2 text-sm font-medium border-b-2 -mb-px transition-colors",
                tipo === aba.id
                  ? "border-emerald-600 text-emerald-700"
                  : "border-transparent text-slate-500 hover:text-slate-700"
              )}
            >
              {aba.nome}
            </button>
          ))}
        </div>
        <a
          href="https://playconsorcios.com.br/"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 pb-2 text-sm font-medium text-emerald-700 hover:underline"
        >
          Abrir site da Play
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>

      <FiltrosCartasContempladas
        credito={credito}
        setCredito={setCredito}
        parcela={parcela}
        setParcela={setParcela}
        categoria={categoria}
        setCategoria={setCategoria}
        maxCartas={maxCartas}
        setMaxCartas={setMaxCartas}
        tolerancia={tolerancia}
        setTolerancia={setTolerancia}
        parceiros={parceiros}
        setParceiros={setParceiros}
        administradoras={administradoras}
        setAdministradoras={setAdministradoras}
        opcoesAdministradoras={opcoesAdministradoras}
        onBuscar={buscar}
        carregando={busca.isPending}
      />

      {fontesComFalha.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            {fontesComFalha.map((fonte) => (
              <p key={fonte.fonte}>
                <b>{fonte.nome}:</b> {fonte.erro || fonte.detalhe}
              </p>
            ))}
          </div>
        </div>
      )}

      {data ? (
        <>
          <DestaquesCartas
            recomendacoes={data.recomendacoes}
            parcelaDesejada={data.parcela_desejada}
            onOpen={setSelecionada}
          />
          <TabelaCartasContempladas
            resultados={resultados}
            total={data.total_combinacoes}
            avisoVazio={avisoVazio}
            onAbrir={setSelecionada}
            onAtualizar={buscar}
          />
        </>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white py-12 text-center">
          <WalletCards className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="font-semibold text-slate-700">Informe o crédito que o cliente precisa</h3>
          <p className="text-sm text-slate-500 mt-1">
            Comparamos cartas individuais e composições da mesma administradora e do mesmo parceiro.
          </p>
        </div>
      )}

      <ComposicaoDialogo resultado={selecionada} onClose={() => setSelecionada(null)} />
    </div>
  );
}