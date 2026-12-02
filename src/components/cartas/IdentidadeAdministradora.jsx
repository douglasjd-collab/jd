import React from "react";
import { cn } from "@/lib/utils";

export default function IdentidadeAdministradora({ nome, imagem, size = "md", className }) {
  const medidas = size === "xs" ? "w-5 h-5 text-[9px]" : "w-7 h-7 text-[10px]";
  const iniciais = String(nome || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((parte) => parte[0])
    .join("")
    .toUpperCase();

  return (
    <div className={cn("flex items-center gap-2 min-w-0", className)}>
      {imagem ? (
        <img
          src={imagem}
          alt={nome || "Administradora"}
          className={cn(medidas, "rounded-full object-cover bg-white border border-slate-200 shrink-0")}
        />
      ) : (
        <span
          className={cn(
            medidas,
            "rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100 font-bold flex items-center justify-center shrink-0"
          )}
        >
          {iniciais}
        </span>
      )}
      <span className="truncate">{nome || "Administradora não informada"}</span>
    </div>
  );
}