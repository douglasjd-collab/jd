const FONTES = {
  fraga_bitello: {
    nome: "Fraga & Bitello",
    contemplados: "https://fragaebitelloconsorcios.com.br/api/json/contemplados",
    desagios: "https://fragaebitelloconsorcios.com.br/api/json/desagios",
  },
  jobs_consorcios: {
    nome: "Consórcios Digital / Jobs",
    // API de Parceiros — autenticação por header X-API-Key (chave nos ajustes da conta).
    contempladas: "https://jobs.consorcios.app/api/partners/v1/contempladas/",
  },
};

const num = (v: unknown) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const raw = (v ?? "").toString().trim().replace(/R\$|\s/g, "");
  if (!raw) return 0;
  let normalizado = raw;
  if (raw.includes(",")) {
    // Formato brasileiro: "1.234,56"
    normalizado = raw.replace(/\./g, "").replace(",", ".");
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(raw)) {
    // Ponto usado só como separador de milhar: "100.000"
    normalizado = raw.replace(/\./g, "");
  }
  const n = Number(normalizado.replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

const texto = (v: unknown) => (v ?? "").toString().trim();

const normalizaStatus = (v: unknown) => {
  const s = texto(v).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (s.includes("indisp")) return "indisponivel";
  if (!s || s === "reservar" || s.includes("dispon")) return "disponivel";
  if (s.includes("reservad")) return "reservada";
  if (s.includes("vend")) return "vendida";
  if (s.includes("indisp")) return "indisponivel";
  return "disponivel";
};

const normalizaCarta = (item: any, origem: "contemplados" | "desagios") => ({
  id: `fraga_bitello:${origem}:${item.id}`,
  codigo: texto(item.id),
  fornecedor: "fraga_bitello",
  fornecedor_nome: "Fraga & Bitello",
  origem,
  categoria: texto(item.categoria) || "Outros",
  administradora: texto(item.administradora) || "Não informada",
  administradora_img: texto(item.administradora_img),
  valor_credito: num(item.valor_credito),
  valor_credito_original: num(item.valor_credito_original),
  entrada_api: num(item.entrada),
  entrada_sem_comissao: num(item.entrada_sem_comissao),
  percentual_comissao_entrada: 5,
  entrada: num(item.entrada_sem_comissao) > 0
    ? Math.round((num(item.entrada_sem_comissao) + num(item.valor_credito) * 0.05) * 100) / 100
    : num(item.entrada),
  parcelas: Math.max(0, Math.trunc(num(item.parcelas))),
  valor_parcela: num(item.valor_parcela),
  saldo_devedor: num(item.saldo_devedor),
  taxa_transferencia: num(item.taxa_transferencia),
  seguro: num(item.seguro),
  fundo: num(item.fundo),
  prox_reajuste: item.prox_reajuste || null,
  status: normalizaStatus(item.reserva),
  disponibilidade_original: texto(item.reserva),
  // A API F&B não fornece uma taxa percentual explícita.
  taxa: null,
});

async function carregarFragaBitello(tipo: "contemplados" | "desagios") {
  const url = FONTES.fraga_bitello[tipo];
  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    if (response.status === 410) throw new Error("Integração Fraga & Bitello desativada pelo fornecedor em 12/11/2026. Atualize a integração na área do parceiro.");
    throw new Error(`Fraga & Bitello respondeu HTTP ${response.status}`);
  }

  const data = await response.json();
  if (!Array.isArray(data)) throw new Error("Resposta inválida da Fraga & Bitello");
  return data.map((item) => normalizaCarta(item, tipo));
}

const PAGINA_JOBS = 100;
const MAX_PAGINAS_JOBS = 100;

// API de Parceiros da Consórcios Digital / Jobs: uma linha por cota contemplada
// disponível para revenda. Os valores chegam como texto numérico ("121442.83"),
// autenticados pelo header X-API-Key.
const normalizaCartaJobs = (item: any, indice: number) => {
  const codigo = texto(item?.cod) || String(indice + 1);
  const valorCredito = num(item?.credito);
  const entrada = num(item?.entrada);
  const segmento = texto(item?.segmento) || "Outros";

  return {
    id: `jobs_consorcios:contemplados:${codigo}`,
    codigo,
    fornecedor: "jobs_consorcios",
    fornecedor_nome: FONTES.jobs_consorcios.nome,
    origem: "contemplados",
    categoria: segmento,
    segmento,
    administradora: texto(item?.adm) || "Não informada",
    administradora_img: "",
    valor_credito: valorCredito,
    valor_credito_original: valorCredito,
    entrada_api: entrada,
    entrada_sem_comissao: entrada,
    percentual_comissao_entrada: 5,
    percentual_entrada: num(item?.per_entrada),
    entrada: Math.round((entrada + valorCredito * 0.05) * 100) / 100,
    parcelas: Math.max(0, Math.trunc(num(item?.prazo))),
    valor_parcela: num(item?.parcela),
    saldo_devedor: num(item?.saldo_devedor),
    taxa_transferencia: num(item?.transferencia),
    seguro: 0,
    fundo: 0,
    prox_reajuste: null,
    status: "disponivel",
    disponibilidade_original: "Disponível para revenda",
    taxa: null,
  };
};

async function carregarJobsConsorcios() {
  const apiKey = Deno.env.get("JOBS_PARTNERS_API_KEY");
  if (!apiKey) throw new Error("Credenciais da API de Parceiros (JOBS) não configuradas nos Secrets");

  const recebidas: any[] = [];
  let offset = 0;
  let total = Number.POSITIVE_INFINITY;

  for (let pagina = 0; pagina < MAX_PAGINAS_JOBS && offset < total; pagina++) {
    const url = new URL(FONTES.jobs_consorcios.contempladas);
    url.searchParams.set("limit", String(PAGINA_JOBS));
    url.searchParams.set("offset", String(offset));

    const response = await fetch(url.toString(), {
      headers: { "X-API-Key": apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      if (response.status === 401) throw new Error("Chave da API de Parceiros (JOBS) inválida ou de usuário inativo");
      const detalhe = (await response.text().catch(() => "")).slice(0, 200).replace(/\s+/g, " ").trim();
      throw new Error(`Consórcios Digital / JOBS respondeu HTTP ${response.status}${detalhe ? `: ${detalhe}` : ""}`);
    }

    const data = await response.json().catch(() => null);
    const lista = Array.isArray(data?.results) ? data.results : null;
    if (!lista) throw new Error("Formato da lista de contempladas da JOBS não reconhecido");

    total = Number(data?.total_count ?? offset + lista.length) || offset + lista.length;
    if (!lista.length) break;

    recebidas.push(...lista);
    offset += lista.length;
  }

  const normalizadas = recebidas
    .map((item, indice) => normalizaCartaJobs(item, indice))
    .filter((c) => c.valor_credito > 0);

  if (recebidas.length && !normalizadas.length) {
    throw new Error("A JOBS retornou registros, mas o valor de crédito não foi reconhecido. A consulta precisa ser revisada.");
  }
  return normalizadas;
}

const normalizaTexto = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const normalizeAdmin = (v: string) => {
  const base = normalizaTexto(v)
    .replace(/\b(consorcios?|administradora|administradora de consorcios|seguro)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const aliases: Record<string, string> = {
    "hs": "hs",
    "magalu": "magalu",
    "magazine luiza": "magalu",
    "itau": "itau",
    "bradesco": "bradesco",
    "porto": "porto",
    "racon": "racon",
    "canopus": "canopus",
    "embracon": "embracon",
  };
  return aliases[base] || base;
};

// Candidatas consideradas por administradora e composições mantidas em cada nível da busca.
// Mantém a consulta rápida mesmo permitindo composições de até 6 cartas.
const LIMITE_CARTAS_POR_ADM = 45;
const LARGURA_BUSCA_NIVEL = 400;

const somaCredito = (itens: any[]) => itens.reduce((soma, c) => soma + Number(c.valor_credito || 0), 0);
const somaParcela = (itens: any[]) => itens.reduce((soma, c) => soma + Number(c.valor_parcela || 0), 0);

function combinarPorAdministradora(cartas: any[], maxCartas: number, alvo: number, toleranciaPct: number, parcelaDesejada = 0) {
  const disponiveis = cartas.filter((c) => c.status === "disponivel" && c.valor_credito > 0);
  const grupos = new Map<string, any[]>();

  for (const carta of disponiveis) {
    const key = normalizeAdmin(carta.administradora || "");
    if (!key) continue;
    // Composições somente entre cartas da mesma administradora e do mesmo parceiro.
    const chaveGrupo = `${key}|${carta.fornecedor || ""}`;
    if (!grupos.has(chaveGrupo)) grupos.set(chaveGrupo, []);
    grupos.get(chaveGrupo)!.push(carta);
  }

  const tolerancia = alvo > 0 ? Math.max(alvo * (toleranciaPct / 100), 1) : Infinity;
  const min = alvo > 0 ? Math.max(0, alvo - tolerancia) : 0;
  const max = alvo > 0 ? alvo + tolerancia : Infinity;
  const resultados: any[] = [];

  // Nota de qualidade da composição: quanto menor, melhor. Quando o cliente informa a parcela
  // que deseja pagar, ela pesa tanto quanto a proximidade do crédito na escolha das melhores.
  const pontuacao = (itens: any[]) => {
    let nota = alvo > 0 ? Math.abs(somaCredito(itens) - alvo) / alvo : 0;
    if (parcelaDesejada > 0) nota += Math.abs(somaParcela(itens) - parcelaDesejada) / parcelaDesejada;
    return nota;
  };

  const adiciona = (itens: any[]) => {
    const credito = somaCredito(itens);
    if (alvo > 0 && (credito < min || credito > max)) return;
    // A parcela desejada é referência de busca, não filtro: a composição entra mesmo que a
    // parcela fique um pouco acima ou abaixo, e a ordenação mostra a mais próxima primeiro.
    const parcela = somaParcela(itens);
    const ordenadas = [...itens].sort((a, b) => Number(b.valor_credito || 0) - Number(a.valor_credito || 0));
    const taxaValores = ordenadas.map((c) => c.taxa).filter((v) => Number.isFinite(Number(v)));
    resultados.push({
      id: ordenadas.map((c) => c.id).sort().join("+"),
      administradora: ordenadas[0]?.administradora || "Não informada",
      fornecedor: ordenadas[0]?.fornecedor || "",
      fornecedor_nome: ordenadas[0]?.fornecedor_nome || "",
      quantidade_cartas: ordenadas.length,
      cartas: ordenadas,
      valor_credito: credito,
      entrada: ordenadas.reduce((s, c) => s + c.entrada, 0),
      valor_parcela: parcela,
      saldo_devedor: ordenadas.reduce((s, c) => s + Number(c.saldo_devedor || 0), 0),
      parcelas: Math.max(...ordenadas.map((c) => c.parcelas || 0)),
      taxa: taxaValores.length === ordenadas.length && taxaValores.length > 0
        ? taxaValores.reduce((s, v) => s + Number(v), 0) / taxaValores.length
        : null,
      diferenca_alvo: alvo > 0 ? Math.abs(credito - alvo) : 0,
      diferenca_parcela: parcelaDesejada > 0 ? Math.abs(parcela - parcelaDesejada) : 0,
    });
  };

  for (const arrOriginal of grupos.values()) {
    // Limita o conjunto por administradora aos itens mais próximos do alvo para evitar explosão combinatória.
    const arr = [...arrOriginal]
      .sort((a, b) => Math.abs(a.valor_credito - alvo) - Math.abs(b.valor_credito - alvo))
      .slice(0, LIMITE_CARTAS_POR_ADM);

    // Cresce as composições de 1 até maxCartas, mantendo por nível apenas as mais promissoras
    // (mais próximas do alvo e ainda dentro do teto). Assim o sistema avalia 2, 3, 4, 5 ou 6
    // cartas e escolhe a melhor composição, sem tentar todas as combinações possíveis.
    let nivel: any[][] = arr.map((carta) => [carta]);
    // Avaliar todas as cartas individuais; o corte limita somente composições.
    for (const carta of arrOriginal) adiciona([carta]);

    for (let tamanho = 2; tamanho <= maxCartas && nivel.length; tamanho++) {
      const proximo = new Map<string, any[]>();
      for (const itens of nivel) {
        const creditoAtual = somaCredito(itens);
        if (max !== Infinity && creditoAtual >= max) continue;
        for (const carta of arr) {
          if (itens.some((c) => c.id === carta.id)) continue;
          const credito = creditoAtual + Number(carta.valor_credito || 0);
          if (max !== Infinity && credito > max) continue;
          const composicao = [...itens, carta];
          proximo.set(composicao.map((c) => c.id).sort().join("+"), composicao);
        }
      }
      nivel = [...proximo.values()]
        .sort((a, b) => pontuacao(a) - pontuacao(b))
        .slice(0, LARGURA_BUSCA_NIVEL);
      for (const itens of nivel) adiciona(itens);
    }
  }

  const unicos = new Map<string, any>();
  for (const r of resultados) unicos.set(r.id, r);
  return [...unicos.values()];
}

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") return new Response(null, { status: 204 });
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const tipo = body?.tipo === "desagios" ? "desagios" : "contemplados";
    const creditoDesejado = Math.max(0, num(body?.credito_desejado));
    const toleranciaPct = Math.min(50, Math.max(0, num(body?.tolerancia_percentual ?? 10)));
    const maxCartas = Math.min(6, Math.max(1, Math.trunc(num(body?.max_cartas ?? 6))));
    const parcelaDesejada = Math.max(0, num(body?.parcela_desejada));
    const categoria = texto(body?.categoria).toLowerCase();
    const administradora = texto(body?.administradora).toLowerCase();
    const parceiros = Array.isArray(body?.parceiros)
      ? body.parceiros.map((p: unknown) => texto(p)).filter(Boolean)
      : [];
    const administradoras = Array.isArray(body?.administradoras)
      ? body.administradoras.map((a: unknown) => normalizaTexto(texto(a))).filter(Boolean)
      : [];
    const fbAtiva = !parceiros.length || parceiros.includes("fraga_bitello");
    const jobsAtiva = !parceiros.length || parceiros.includes("jobs_consorcios");

    const statusFontes: any[] = [];
    let cartas: any[] = [];

    if (fbAtiva) {
      try {
        const fb = await carregarFragaBitello(tipo);
        cartas.push(...fb);
        statusFontes.push({ fonte: "fraga_bitello", nome: "Fraga & Bitello", status: "conectada", quantidade: fb.length });
      } catch (error) {
        statusFontes.push({ fonte: "fraga_bitello", nome: "Fraga & Bitello", status: "erro", erro: error?.message || String(error), quantidade: 0 });
      }
    }

    // A Play Consórcios não disponibiliza API pública. Não tentamos um endpoint inexistente,
    // evitando erro falso no CRM. A próxima etapa dessa fonte deve usar integração via site
    // (ou importação estruturada), separada da integração JSON da F&B.
    statusFontes.push({
      fonte: "play_consorcios",
      nome: "Play Consórcios",
      status: "site_sem_api",
      quantidade: 0,
      detalhe: tipo === "contemplados" ? "Fonte via site — sem API pública" : "Deságios não disponíveis via API",
    });

    if (tipo === "contemplados" && jobsAtiva) {
      try {
        const jobs = await carregarJobsConsorcios();
        cartas.push(...jobs);
        statusFontes.push({
          fonte: "jobs_consorcios",
          nome: FONTES.jobs_consorcios.nome,
          status: "conectada",
          quantidade: jobs.length,
        });
      } catch (error) {
        const mensagem = error?.message || String(error);
        const credenciaisPendentes = mensagem.includes("não configuradas");
        statusFontes.push({
          fonte: "jobs_consorcios",
          nome: FONTES.jobs_consorcios.nome,
          status: credenciaisPendentes ? "pendente" : "erro",
          erro: credenciaisPendentes ? undefined : mensagem,
          detalhe: mensagem,
          quantidade: 0,
        });
      }
    } else if (tipo !== "contemplados") {
      statusFontes.push({
        fonte: "jobs_consorcios",
        nome: FONTES.jobs_consorcios.nome,
        status: "pendente",
        quantidade: 0,
        detalhe: "O endpoint fornecido pela JOBS contempla somente cartas contempladas",
      });
    }

    if (categoria && categoria !== "todas") {
      const cat = normalizaTexto(categoria);
      cartas = cartas.filter((c) => normalizaTexto(c.categoria || "").includes(cat));
    }
    if (administradora) {
      const adm = normalizaTexto(administradora);
      cartas = cartas.filter((c) => normalizaTexto(c.administradora || "").includes(adm));
    }

    // Opções do seletor de bancos/administradoras: sempre a partir da consulta completa.
    // Nomes que só diferem em maiúsculas/minúsculas viram uma única opção.
    const mapaAdministradoras = new Map<string, string>();
    for (const carta of cartas) {
      const nome = texto(carta.administradora);
      if (!nome || nome === "Não informada") continue;
      const chave = normalizaTexto(nome);
      const atual = mapaAdministradoras.get(chave);
      const ehCaixaAlta = nome === nome.toUpperCase();
      if (!atual || (atual === atual.toUpperCase() && !ehCaixaAlta)) mapaAdministradoras.set(chave, nome);
    }
    const administradorasDisponiveis = [...mapaAdministradoras.values()].sort((a, b) => a.localeCompare(b, "pt-BR"));

    if (administradoras.length) {
      cartas = cartas.filter((c) => administradoras.includes(normalizaTexto(c.administradora || "")));
    }

    const combinacoes = combinarPorAdministradora(cartas, maxCartas, creditoDesejado, toleranciaPct, parcelaDesejada);
    // Sem parcela informada a busca segue exatamente como antes: primeiro o plano mais próximo do crédito.
    // Com parcela informada, o plano cuja parcela total mais se aproxima dela vem primeiro
    // (não precisa ser exata).
    const porProximidade = [...combinacoes].sort((a, b) =>
      (parcelaDesejada > 0 ? a.diferenca_parcela - b.diferenca_parcela : 0) ||
      a.diferenca_alvo - b.diferenca_alvo ||
      a.quantidade_cartas - b.quantidade_cartas ||
      a.entrada - b.entrada
    );
    const porParcelaMaisProxima = [...combinacoes].sort((a, b) =>
      a.diferenca_parcela - b.diferenca_parcela ||
      a.diferenca_alvo - b.diferenca_alvo ||
      a.quantidade_cartas - b.quantidade_cartas
    );
    const porEntrada = [...combinacoes].sort((a, b) => a.entrada - b.entrada || a.diferenca_alvo - b.diferenca_alvo);
    const porParcela = [...combinacoes].sort((a, b) => a.valor_parcela - b.valor_parcela || a.diferenca_alvo - b.diferenca_alvo);
    const porMenorSaldoEntrada = [...combinacoes].sort((a, b) =>
      a.saldo_devedor - b.saldo_devedor ||
      a.entrada - b.entrada ||
      a.diferenca_alvo - b.diferenca_alvo
    );

    return Response.json({
      ok: true,
      tipo,
      atualizado_em: new Date().toISOString(),
      credito_desejado: creditoDesejado,
      parcela_desejada: parcelaDesejada,
      tolerancia_percentual: toleranciaPct,
      consulta_parcial: statusFontes.some((f) => f.status === "erro" || f.status === "pendente"),
      total_cartas_recebidas: cartas.length,
      total_combinacoes: combinacoes.length,
      fontes: statusFontes,
      administradoras_disponiveis: administradorasDisponiveis,
      recomendacoes: {
        menor_entrada: porEntrada[0] || null,
        menor_parcela: porParcela[0] || null,
        menor_taxa: porMenorSaldoEntrada[0] || null,
        mais_proxima: porProximidade[0] || null,
        parcela_mais_proxima: parcelaDesejada > 0 ? (porParcelaMaisProxima[0] || null) : null,
      },
      resultados: porProximidade.slice(0, 150),
    });
  } catch (error) {
    return Response.json({ ok: false, error: error?.message || String(error) }, { status: 500 });
  }
});