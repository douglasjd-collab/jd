export const moneyBR = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const parseMoney = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  return digits ? Number(digits) / 100 : 0;
};

export const formatInputMoney = (v) => (v ? Number(v).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "");

export const PARCEIROS = [
  { id: "jobs_consorcios", nome: "Jobs", pill: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  { id: "fraga_bitello", nome: "Fraga & Bitello", pill: "bg-sky-50 text-sky-700 border-sky-200" },
];

export const parceiroInfo = (fornecedor) =>
  PARCEIROS.find((p) => p.id === fornecedor) || {
    id: fornecedor || "outro",
    nome: "Parceiro",
    pill: "bg-slate-50 text-slate-600 border-slate-200",
  };

export const montarTextoProposta = (result) => {
  const cartas = [...(result?.cartas || [])].sort((a, b) => Number(a.parcelas || 0) - Number(b.parcelas || 0));
  const linhas = [
    "💳 *CARTA CONTEMPLADA*",
    "",
    `Crédito total: ${moneyBR(result?.valor_credito)}`,
    `Entrada total: ${moneyBR(result?.entrada)}`,
    `Administradora: ${result?.administradora || "Não informada"}`,
    `Saldo devedor total: ${moneyBR(result?.saldo_devedor)}`,
    "",
  ];

  if (cartas.length > 1) {
    linhas.push("📊 *Evolução da parcela mensal*");
    const prazos = [...new Set(cartas.map((c) => Number(c.parcelas || 0)).filter(Boolean))].sort((a, b) => a - b);
    let inicio = 1;
    prazos.forEach((fim) => {
      const ativas = cartas.filter((c) => Number(c.parcelas || 0) >= fim);
      const total = ativas.reduce((soma, c) => soma + Number(c.valor_parcela || 0), 0);
      const periodo = inicio === fim ? `${inicio}ª parcela` : `Da ${inicio}ª à ${fim}ª parcela`;
      linhas.push(`${periodo}: ${moneyBR(total)} por mês`);
      inicio = fim + 1;
    });
    linhas.push("");
  }

  cartas.forEach((c, index) => {
    linhas.push(
      `📄 *Carta ${index + 1}*`,
      `Código: ${c.codigo || "—"}`,
      `Crédito: ${moneyBR(c.valor_credito)}`,
      `Entrada: ${moneyBR(c.entrada)}`,
      `Prazo: ${c.parcelas || "—"}x de ${moneyBR(c.valor_parcela)}`,
      `Administradora: ${c.administradora || "Não informada"}`
    );
    if (Number(c.saldo_devedor) > 0) linhas.push(`Saldo devedor: ${moneyBR(c.saldo_devedor)}`);
    if (Number(c.taxa_transferencia) > 0) linhas.push(`Transferência: ${moneyBR(c.taxa_transferencia)}`);
    if (Number(c.seguro) > 0) linhas.push(`Seguro de vida: ${moneyBR(c.seguro)}`);
    linhas.push("");
  });

  linhas.push("Consulte disponibilidade e condições atualizadas.");
  return linhas.join("\n");
};