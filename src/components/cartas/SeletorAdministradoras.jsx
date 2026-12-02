import React, { useMemo, useState } from "react";
import { Search, X } from "lucide-react";

export default function SeletorAdministradoras({ opcoes = [], selecionadas = [], onChange }) {
  const [termo, setTermo] = useState("");
  const [aberto, setAberto] = useState(false);

  const filtradas = useMemo(() => {
    const busca = termo.trim().toLowerCase();
    return opcoes
      .filter((opcao) => !selecionadas.includes(opcao))
      .filter((opcao) => !busca || opcao.toLowerCase().includes(busca))
      .slice(0, 8);
  }, [opcoes, selecionadas, termo]);

  const adicionar = (nome) => {
    onChange([...selecionadas, nome]);
    setTermo("");
    setAberto(false);
  };

  const remover = (nome) => onChange(selecionadas.filter((item) => item !== nome));

  return (
    <div className="relative">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 min-h-[42px]">
        {selecionadas.map((nome) => (
          <span
            key={nome}
            className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700"
          >
            {nome}
            <button type="button" onClick={() => remover(nome)} aria-label={`Remover ${nome}`} className="hover:text-emerald-900">
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
        <div className="flex items-center gap-2 flex-1 min-w-[180px]">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            className="flex-1 text-sm outline-none bg-transparent"
            placeholder="Buscar bancos e administradoras..."
            value={termo}
            onChange={(e) => {
              setTermo(e.target.value);
              setAberto(true);
            }}
            onFocus={() => setAberto(true)}
            onBlur={() => window.setTimeout(() => setAberto(false), 150)}
          />
        </div>
      </div>

      {aberto && filtradas.length > 0 && (
        <div className="absolute z-30 mt-1 w-full max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {filtradas.map((opcao) => (
            <button
              key={opcao}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => adicionar(opcao)}
              className="w-full text-left px-3 py-2 text-sm text-slate-700 hover:bg-emerald-50"
            >
              {opcao}
            </button>
          ))}
        </div>
      )}

      {!opcoes.length && (
        <p className="text-xs text-slate-400 mt-1">As administradoras aparecem depois da primeira busca.</p>
      )}
    </div>
  );
}