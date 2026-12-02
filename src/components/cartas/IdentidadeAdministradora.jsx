import React from "react";
import { cn } from "@/lib/utils";

const logos = import.meta.glob("../../assets/administradoras/*.png", { eager: true, import: "default" });
const apelidos = {
  bb: "banco-do-brasil", hs: "hs-consorcios", xs5: "xs5-consorcios",
  porto: "porto-seguro", "porto-seguro-af": "porto-seguro", "porto-seguro-vp": "porto-seguro",
  "itau-15-anos": "itau", "magazine-luisa": "magalu", "magazine-luiza": "magalu",
};

export default function IdentidadeAdministradora({ nome, imagem, size = "md", className }) {
  const chave = String(nome || "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const local = logos[`../../assets/administradoras/${apelidos[chave] || chave}.png`];
  const [falhas, setFalhas] = React.useState([]);
  const logo = [local, imagem].find(url => url && !falhas.includes(url));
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
      {logo ? (
        <img
          src={logo}
          onError={() => setFalhas(anteriores => [...anteriores, logo])}
          alt=""
          className={cn(medidas, "rounded-md object-contain bg-white border border-slate-200 shrink-0")}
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