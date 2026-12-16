import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarConversaAutorizada } from '../../shared/acessoWhatsappShared.ts';

const perfisComEscopo = ['vendedor', 'parceiro'];
const equipe = ['admin', 'gerente', 'master', 'super_admin', 'colaborador', 'funcionario', 'colaborador_vendedor'];
const nomeCliente = (c: any) => c.nome_completo || c.pj_razao_social || c.pj_nome_fantasia || 'Cliente';
const digitos = (s: any) => String(s || '').replace(/\D/g, '');
const unicos = (lista: any[]) => [...new Map(lista.map(c => [c.id, c])).values()];
const caminho = (pagina: string, campo: string, id: string) => '/' + pagina + '?' + campo + '=' + encodeURIComponent(id);

function telefonesDaConversa(conversa: any) {
  const numero = digitos(conversa.cliente_telefone);
  const nacional = numero.startsWith('55') && [12, 13].includes(numero.length) ? numero.slice(2) : numero;
  if (![10, 11].includes(nacional.length)) return null;
  const ddd = nacional.slice(0, 2);
  const local = nacional.slice(2);
  const formatos = local.length === 8
    ? [local, ...(/^[6-9]/.test(local) ? ['9' + local] : [])]
    : [local, ...(local.startsWith('9') ? [local.slice(1)] : [])];
  const variantes = formatos.flatMap(t => [ddd + t, '55' + ddd + t]);
  const digitosLocais = formatos.map(t => t.split('').join('[\\s.-]*')).join('|');
  return { variantes, formatado: { $regex: '^(?:\\+?55[\\s.-]*)?\\(?' + ddd + '\\)?[\\s.-]*(?:' + digitosLocais + ')\\s*$' } };
}

function statusConsulta(erro: any): number {
  return Number(erro?.status ?? erro?.response?.status ?? 0);
}

async function consultar<T>(origem: string, carregar: () => Promise<T>): Promise<T> {
  try {
    return await carregar();
  } catch (erro) {
    const status = statusConsulta(erro);
    if (status === 429 || (status !== 0 && status < 500)) {
      console.warn('[Informações do lead] Consulta recusada', origem, status);
      throw erro;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
    try {
      return await carregar();
    } catch (erroFinal) {
      console.warn('[Informações do lead] Consulta indisponível', origem, statusConsulta(erroFinal));
      throw erroFinal;
    }
  }
}

function valorConsulta(resultado: PromiseSettledResult<any[]>): any[] {
  return resultado.status === 'fulfilled' ? resultado.value : [];
}

async function clientesPossiveis(db: any, conversa: any) {
  const empresa_id = conversa.empresa_id;
  const telefone = String(conversa.cliente_telefone || '');
  if (/@(?:g\.us|broadcast|lid)/i.test(telefone + ' ' + (conversa.whatsapp_id || '')) || /^(ig_|lid_)/i.test(telefone)) return [];
  if (conversa.cliente_id) {
    const vinculados = await consultar<any[]>('cliente vinculado', () => db.Cliente.filter({ id: conversa.cliente_id, empresa_id }, 'id', 1));
    if (vinculados.length) return vinculados;
  }
  const telefones = telefonesDaConversa(conversa);
  if (!telefones) return [];
  const telefoneVinculado = { $in: telefones.variantes };
  const [contatos, extras, cadastros] = await Promise.all([
    consultar<any[]>('contato WhatsApp', () => db.ContatoWhatsapp.filter({ empresa_id, telefone: telefoneVinculado }, '-updated_date', 100)),
    consultar<any[]>('telefones do cadastro', () => db.ClienteTelefone.filter({ empresa_id, telefone: telefoneVinculado, status: { $ne: 'inativo' } }, '-updated_date', 100)),
    consultar<any[]>('busca de cadastro pelo telefone', () => db.Cliente.filter({ empresa_id, $or: [
      { celular: telefones.formatado }, { telefone_fixo: telefones.formatado },
      { pj_celular: telefones.formatado }, { pj_telefone_fixo: telefones.formatado },
    ] }, 'nome_completo', 100)),
  ]);
  const ids = [...new Set([...contatos, ...extras].map(c => c.cliente_id).filter(Boolean))];
  const vinculados = ids.length ? await consultar<any[]>('cadastros com telefone vinculado', () => db.Cliente.filter({ empresa_id, id: { $in: ids } }, 'nome_completo', 200)) : [];
  return unicos([...vinculados, ...cadastros]);
}

const tipoBem: Record<string, string> = {
  automovel: 'Automóvel', imovel: 'Imóvel', motocicleta: 'Motocicleta',
  servico: 'Serviço', bens_moveis: 'Bens móveis',
};
const produtoBase: Record<string, { nome: string; entidade: string }> = {
  CONSORCIO: { nome: 'Consórcio', entidade: 'VendaConsorcio' },
  FINANCIAMENTO: { nome: 'Financiamento', entidade: 'VendaFinanciamento' },
  EMPRESTIMO_CONSIGNADO: { nome: 'Empréstimo consignado', entidade: 'VendaConsignado' },
  EMPRESTIMO_PESSOAL: { nome: 'Empréstimo pessoal', entidade: 'VendaEmprestimoPessoal' },
};
const produtoProposta: Record<string, string> = { consorcio: 'Consórcio', financiamento: 'Financiamento', emprestimo: 'Empréstimo' };
const statusContratado = new Set(['ativa', 'ativo', 'paga', 'pago', 'contemplada', 'contratado', 'liberado', 'comissao_recebida', 'pago_pelo_banco']);
const rotuloStatus: Record<string, string> = { em_dia: 'Em dia', comissao_recebida: 'Comissão recebida', pago_pelo_banco: 'Pago pelo banco' };

function item(origem: string, reg: any, campos: any) {
  const status = String(campos.status || reg.status || '').trim().toLowerCase();
  return {
    id: origem + ':' + reg.id, produto: campos.produto, instituicao: campos.instituicao || '',
    descricao: campos.descricao || '', contrato: campos.contrato || '',
    grupo: campos.grupo || '', cota: campos.cota || '',
    status: rotuloStatus[status] || status.replaceAll('_', ' '),
    caminho: campos.caminho || '', data: reg.data_venda || reg.created_date || '',
  };
}

async function resumoProdutos(db: any, cliente: any, podeVerRegistro: (reg: any) => boolean) {
  const filtro = { empresa_id: cliente.empresa_id, cliente_id: cliente.id };
  const cpf = digitos(cliente.cpf);
  const cpfFormatado = cpf.length === 11 ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : '';
  const documentos = [...new Set([cpf, cpfFormatado, cliente.cpf].filter(Boolean))];
  const filtroComDocumento = documentos.length && cpf.length === 11
    ? { empresa_id: cliente.empresa_id, $or: [
        { cliente_id: cliente.id }, { cliente_id: { $in: [null, ''] }, cliente_cpf: { $in: documentos } },
      ] }
    : filtro;
  const consultas = [
    ['vendas de consórcio', () => db.Venda.filter(filtroComDocumento, '-data_venda', 100)],
    ['vendas por produto', () => db.VendaBase.filter(filtro, '-data_venda', 100)],
    ['seguros', () => db.PropostaSeguro.filter(filtroComDocumento, '-created_date', 100)],
    ['financiamentos', () => db.FinanciamentoVeiculo.filter(filtroComDocumento, '-created_date', 100)],
    ['propostas', () => db.Proposta.filter(filtroComDocumento, '-data_venda', 100)],
    ['funil', () => db.Oportunidade.filter({ ...filtro, status: 'aberta' }, '-created_date', 100)],
  ] as const;
  const fontes: PromiseSettledResult<any[]>[] = [];
  let limiteAtingido = false;
  for (const [nome, carregar] of consultas) {
    if (limiteAtingido) {
      fontes.push({ status: 'rejected', reason: null });
      continue;
    }
    try {
      fontes.push({ status: 'fulfilled', value: await consultar<any[]>(nome, carregar) });
    } catch (erro) {
      limiteAtingido = statusConsulta(erro) === 429;
      fontes.push({ status: 'rejected', reason: erro });
    }
  }
  const [vendas, bases, seguros, financiamentos, propostas, funil] = fontes.map(valorConsulta);
  const produtos = vendas.filter(podeVerRegistro).map(v => item('venda', v, {
    produto: 'Consórcio', instituicao: v.administradora_nome, descricao: tipoBem[v.tipo],
    grupo: v.grupo, cota: v.cota, contrato: v.contrato, caminho: caminho('VendaDetalhes', 'id', v.id),
  }));
  const andamento = [];
  const basesPermitidas = bases.filter(podeVerRegistro);
  const detalhes = limiteAtingido ? [] : await Promise.allSettled(Object.entries(produtoBase).map(async ([tipo, config]) => {
    const ids = basesPermitidas.filter(v => v.produto === tipo).map(v => v.id);
    return ids.length ? consultar<any[]>(config.entidade, () => db[config.entidade].filter({ venda_base_id: { $in: ids } }, '-created_date', 100)) : [];
  }));
  const registrosDetalhe = detalhes.flatMap(valorConsulta);
  const porVenda = new Map(registrosDetalhe.map(d => [d.venda_base_id, d]));
  for (const v of basesPermitidas) {
    const config = produtoBase[v.produto];
    if (!config) continue;
    const d: any = porVenda.get(v.id) || {};
    const rota = v.produto === 'FINANCIAMENTO' ? caminho('VendasFinanciamento', 'venda_id', v.id)
      : v.produto.startsWith('EMPRESTIMO') ? caminho('VendaEmprestimoDetalhes', 'id', v.id) : '';
    produtos.push(item('venda_base', v, {
      produto: config.nome, instituicao: d.administradora_nome || d.banco || v.empresa_parceira,
      descricao: tipoBem[d.tipo_bem] || d.tipo_financiamento, grupo: d.grupo, cota: d.cota,
      contrato: d.contrato || d.numero_contrato || d.numero_ade, status: d.status || v.status, caminho: rota,
    }));
  }
  for (const p of seguros.filter(podeVerRegistro)) {
    const registro = item('seguro', p, {
      produto: 'Seguro / Proteção veicular', instituicao: p.seguradora_nome,
      descricao: [p.veiculo_marca, p.veiculo_modelo].filter(Boolean).join(' ') || p.tipo_seguro,
      contrato: p.numero_proposta, caminho: caminho('Seguros', 'proposta_id', p.id),
    });
    (p.status === 'pendente' ? andamento : produtos).push(registro);
  }
  for (const p of financiamentos.filter(podeVerRegistro)) {
    const registro = item('financiamento', p, {
      produto: 'Financiamento', instituicao: p.banco || p.empresa_parceira_nome,
      contrato: p.numero_contrato,
    });
    if (statusContratado.has(p.status) || p.status === 'contrato_emitido') produtos.push(registro);
    else if (!['reprovado', 'cancelado'].includes(p.status)) andamento.push(registro);
  }
  for (const p of propostas.filter(podeVerRegistro)) {
    const registro = item('proposta', p, {
      produto: produtoProposta[p.produto] || 'Proposta',
      instituicao: p.administradora_nome || p.financiamento_banco || p.empresa_parceira_nome || p.banco_origem_nome,
      contrato: p.contrato, grupo: p.grupo, cota: p.cota, status: p.status_atual || p.status,
      caminho: p.produto === 'emprestimo' ? caminho('PropostaEmprestimoDetalhes', 'id', p.id) : '',
    });
    const status = String(p.status_atual || p.status || '').trim().toLowerCase();
    if (statusContratado.has(status)) produtos.push(registro);
    else if (!['perdida', 'cancelada', 'cancelado', 'reprovada', 'reprovado'].includes(status)) andamento.push(registro);
  }
  for (const o of funil.filter(podeVerRegistro)) {
    andamento.push(item('funil', o, {
      produto: produtoProposta[o.produto] || o.produto?.replaceAll('_', ' ') || 'Oportunidade',
      descricao: o.etapa_nome, caminho: caminho('FunilVendas', 'oportunidade_id', o.id),
    }));
  }
  const chaves = new Set();
  const produtosUnicos = produtos.filter(p => {
    const referencia = p.contrato || (p.grupo && p.cota ? p.grupo + '/' + p.cota : '');
    if (!referencia || !p.instituicao) return true;
    const chave = String(p.produto + '|' + p.instituicao + '|' + referencia).trim().toLowerCase();
    if (chaves.has(chave)) return false;
    chaves.add(chave);
    return true;
  });
  const origens = [
    ...['Venda', 'VendaBase', 'PropostaSeguro', 'FinanciamentoVeiculo', 'Proposta', 'Oportunidade']
      .flatMap((nome, indice) => valorConsulta(fontes[indice]).map(row => nome + ':' + row.id)),
    ...Object.values(produtoBase)
      .flatMap(({ entidade }, indice) => detalhes[indice]
        ? valorConsulta(detalhes[indice]).map(row => entidade + ':' + row.id) : []),
  ];
  return {
    produtos: produtosUnicos, andamento, origens,
    consulta_parcial: [...fontes, ...detalhes].some(fonte => fonte.status === 'rejected'),
    limite_atingido: limiteAtingido,
  };
}

// A ficha cadastral vem do registro atual. Somente o resumo de produtos é
// materializado, e a autorização da conversa continua sendo validada a cada leitura.
const VALIDADE_RESUMO_MS = 24 * 60 * 60 * 1000;

async function produtosComResumo(db: any, cliente: any, atualizar: boolean) {
  const filtro = { empresa_id: cliente.empresa_id, cliente_id: cliente.id };
  let entrada: any;
  try {
    [entrada] = await db.ResumoProdutosLead.filter(filtro, '-updated_date', 1);
    if (entrada?.resumo && entrada?.carregado_em && !atualizar &&
        Date.now() - Date.parse(entrada.carregado_em) < VALIDADE_RESUMO_MS) {
      return entrada.resumo;
    }
    if (!entrada) {
      entrada = await db.ResumoProdutosLead.create({ ...filtro, revisao: crypto.randomUUID(), origens: [] });
    }
  } catch (erro) {
    // Não dispare consultas adicionais se o próprio armazenamento sofreu rate limit.
    if (statusConsulta(erro) === 429) throw erro;
    console.warn('[Informações do lead] Armazenamento indisponível', statusConsulta(erro));
  }

  const resumo = await resumoProdutos(db, cliente, () => true);
  if (entrada?.id && !resumo.consulta_parcial) {
    try {
      await db.ResumoProdutosLead.updateMany({ id: entrada.id, revisao: entrada.revisao }, { $set: {
        resumo, origens: resumo.origens, carregado_em: new Date().toISOString(), revisao: crypto.randomUUID(),
      } });
    } catch (erro) {
      console.warn('[Informações do lead] Resumo não gravado', statusConsulta(erro));
    }
  }
  return resumo;
}

export default async function (req: Request) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Sessão inválida' }, { status: 401 });
    const { conversa_id, cliente_id, acao } = await req.json();
    const acesso = await consultar('autorização da conversa', async () => {
      const resultado = await carregarConversaAutorizada({ base44, user, conversaId: conversa_id, consultarCanalDireto: true });
      if ('erro' in resultado && resultado.status >= 500) {
        throw Object.assign(new Error(resultado.erro), { status: resultado.status });
      }
      return resultado;
    });
    if ('erro' in acesso) {
      console.info('[Informações do lead] Acesso recusado', acesso.status, acesso.motivo || '');
      return Response.json({ error: acesso.erro }, { status: acesso.status, headers: acesso.status === 429 ? { 'Retry-After': '10' } : undefined });
    }
    const conversa = acesso.conversa;
    const db = base44.asServiceRole.entities;
    const perfilSessao = user.perfil || user.data?.perfil || '';
    const empresaSessao = user.empresa_id || user.data?.empresa_id;
    const colaboradorSessao = user.colaborador_id || user.data?.colaborador_id;
    const sessaoComEscopo = empresaSessao === conversa.empresa_id &&
      (equipe.includes(perfilSessao) || (perfisComEscopo.includes(perfilSessao) && colaboradorSessao));
    const vinculos = sessaoComEscopo ? [] : await consultar<any[]>('perfil do atendente', () =>
      db.Colaborador.filter({ empresa_id: conversa.empresa_id, user_id: user.id, status: 'ativo' }, 'id', 10)
    );
    const perfil = vinculos[0]?.perfil || perfilSessao;
    const ids = new Set([user.id, ...(sessaoComEscopo && colaboradorSessao ? [colaboradorSessao] : []), ...vinculos.map(v => v.id)]);

    const interno = equipe.includes(perfil);
    const podeVer = (reg: any) => interno || ids.has(reg.vendedor_id) || ids.has(reg.responsavel_id) || ids.has(reg.created_by_id);
    const candidatos = (await clientesPossiveis(db, conversa)).filter(podeVer);
    if (cliente_id && !candidatos.some(c => c.id === cliente_id)) {
      return Response.json({ error: 'Cadastro indisponível para esta conversa' }, { status: 403 });
    }
    const cliente = cliente_id ? candidatos.find(c => c.id === cliente_id) : candidatos.length === 1 ? candidatos[0] : null;
    const cpf = digitos(cliente?.cpf);
    if (acao === 'revelar_cpf') {
      if (!interno || cpf.length !== 11) return Response.json({ error: 'CPF indisponível para este acesso' }, { status: 403 });
      return Response.json({ cpf }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (!cliente) return Response.json({
      candidatos: candidatos.map(c => ({ id: c.id, nome: nomeCliente(c) })),
    });
    const dados = {
      id: cliente.id, nome: nomeCliente(cliente),
      cpf_mascarado: cpf.length === 11 ? '***.***.***-' + cpf.slice(-2) : null,
      pode_revelar_cpf: interno && cpf.length === 11,
      data_nascimento: interno ? cliente.data_nascimento || null : null,
    };
    if (acao === 'resumo_cadastro') {
      return Response.json({ cliente: dados }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const produtos = interno
      ? await produtosComResumo(db, cliente, acao === 'atualizar_produtos')
      : await resumoProdutos(db, cliente, podeVer);
    return Response.json({ cliente: dados, ...produtos }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (erro) {
    const status = statusConsulta(erro);
    console.warn('[Informações do lead] Falha ao carregar a ficha', status);
    if (status === 429) {
      return Response.json({ error: 'Limite temporário de consultas ao CRM' }, { status, headers: { 'Retry-After': '10' } });
    }
    return Response.json({ error: 'Não foi possível carregar a ficha do cliente' }, { status: 503 });
  }
}

