import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = await readFile(new URL('../base44/functions/informacoesLeadBatePapo/entry.ts', import.meta.url), 'utf8');
const mocked = source
  .replace(/^import .*?\n/gm, '')
  .replace(/^const equipe/m, 'const createClientFromRequest = req => req.base44;\nconst carregarConversaAutorizada = ({ base44 }) => base44.acesso;\nconst equipe');
const { default: informar } = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(mocked)).toString('base64'));

function fixture({ perfil = 'colaborador', vinculado, segundo = false, negado = false, falhaFonte = null, statusFalha = 503 } = {}) {
  const filtros = [];
  const empresa = 'empresa-a';
  const cliente = { id: 'cadastro-a', empresa_id: empresa, nome_completo: 'Cliente de teste',
    cpf: '123.456.789-09', data_nascimento: '1990-01-01', celular: '(82) 98835-6018', vendedor_id: 'atendente' };
  const conversa = { id: 'chat-a', empresa_id: empresa, cliente_telefone: '558288356018', cliente_id: vinculado };
  const buscar = (nome, rows = []) => ({
    filter: async (filtro) => {
      filtros.push({ nome, filtro });
      if (nome === falhaFonte) throw Object.assign(new Error("Consulta indisponível"), { status: statusFalha });
      return rows.filter(c => {
        if (typeof filtro.id === 'string' && filtro.id !== c.id) return false;
        if (filtro.id?.$in && !filtro.id.$in.includes(c.id)) return false;
        if (filtro.empresa_id && c.empresa_id !== filtro.empresa_id) return false;
        if (nome === 'Cliente' && filtro.$or) {
          return filtro.$or.some(r => Object.entries(r).some(([k, cond]) => new RegExp(cond.$regex).test(c[k] || '')));
        }
        return true;
      });
    },
  });
  let resumo;
  const entities = {
    ResumoProdutosLead: {
      filter: async () => resumo ? [resumo] : [],
      create: async dados => (resumo = { ...dados, id: 'resumo-a' }),
      updateMany: async (filtro, { $set }) => {
        if (resumo?.revisao !== filtro.revisao) return { updated: 0 };
        resumo = { ...resumo, ...$set };
        return { updated: 1 };
      },
    },
    Cliente: buscar('Cliente', [cliente, ...(segundo ? [{ ...cliente, id: 'cadastro-b', nome_completo: 'Outro cliente' }] : [])]),
    Colaborador: buscar('Colaborador'), ContatoWhatsapp: buscar('ContatoWhatsapp'), ClienteTelefone: buscar('ClienteTelefone'),
    Venda: buscar('Venda', [{ id: 'venda-a', empresa_id: empresa, tipo: 'automovel', administradora_nome: 'Consórcio Canopus',
      status: 'contemplada', grupo: '123', cota: '45', vendedor_id: 'atendente' }]),
    VendaBase: buscar('VendaBase', [{ id: 'fin-a', empresa_id: empresa, produto: 'FINANCIAMENTO', status: 'pago', vendedor_id: 'atendente' }]),
    VendaFinanciamento: buscar('VendaFinanciamento', [{ id: 'det-a', venda_base_id: 'fin-a', banco: 'Banco BV', numero_contrato: 'BV123' }]),
    PropostaSeguro: buscar('PropostaSeguro', [{ id: 'seg-a', empresa_id: empresa, seguradora_nome: 'Premium', status: 'em_dia' }]),
    FinanciamentoVeiculo: buscar('FinanciamentoVeiculo'), Proposta: buscar('Proposta'), Oportunidade: buscar('Oportunidade'),
  };
  const chamar = async (body = {}) => {
    const res = await informar({
      json: async () => ({ conversa_id: 'chat-a', ...body }),
      base44: {
        acesso: negado ? { erro: 'Sem acesso', status: 403 } : { conversa },
        auth: { me: async () => ({ perfil, id: 'atendente' }) },
        asServiceRole: { entities },
      },
    });
    return { status: res.status, body: await res.json() };
  };
  return {
    chamar, filtros,
    cache: () => resumo,
    invalidar: () => { resumo.carregado_em = null; resumo.revisao = 'mudou'; },
  };
}

test('telefone com formatação e nono dígito encontra cadastro e lista instituições', async () => {
  const { chamar } = fixture();
  const { status, body } = await chamar();
  assert.equal(status, 200);
  assert.equal(body.cliente.nome, 'Cliente de teste');
  assert.equal(body.cliente.cpf_mascarado, '***.***.***-09');
  assert.equal(body.cliente.data_nascimento, '1990-01-01');
  assert.equal(body.cliente.cpf, undefined);
  assert.deepEqual(body.produtos.map(p => [p.produto, p.instituicao]), [
    ['Consórcio', 'Consórcio Canopus'], ['Financiamento', 'Banco BV'], ['Seguro / Proteção veicular', 'Premium'],
  ]);
  assert.equal(body.produtos[0].caminho, '/VendaDetalhes?id=venda-a');
  assert.equal((await chamar({ cliente_id: 'cadastro-a', acao: 'revelar_cpf' })).body.cpf, '12345678909');
});

test('cadastros ambíguos não expõem produtos ou CPF antes da escolha', async () => {
  const { chamar } = fixture({ segundo: true });
  const { body } = await chamar();
  assert.equal(body.candidatos.length, 2);
  assert.equal(body.produtos, undefined);
  assert.equal((await chamar({ cliente_id: 'outro-cadastro' })).status, 403);
  assert.equal((await chamar({ cliente_id: 'cadastro-a' })).body.cliente.id, 'cadastro-a');
});

test('acesso ao chat é obrigatório e vendedor não revela CPF completo', async () => {
  const semAcesso = fixture({ negado: true });
  assert.equal((await semAcesso.chamar()).status, 403);
  assert.deepEqual(semAcesso.filtros, []);
  const { chamar } = fixture({ perfil: 'vendedor', vinculado: 'cadastro-a' });
  const { body } = await chamar();
  assert.equal(body.cliente.pode_revelar_cpf, false);
  assert.equal(body.cliente.data_nascimento, null);
  assert.equal(body.produtos.some(p => p.instituicao === 'Premium'), false);
  assert.equal((await chamar({ acao: 'revelar_cpf' })).status, 403);
});


test('falha de uma fonte preserva a ficha e os produtos das fontes disponíveis', async () => {
  const { chamar, filtros } = fixture({ falhaFonte: 'PropostaSeguro' });
  const { status, body } = await chamar();
  assert.equal(status, 200);
  assert.equal(body.cliente.nome, 'Cliente de teste');
  assert.equal(body.consulta_parcial, true);
  assert.ok(body.produtos.some(p => p.instituicao === 'Consórcio Canopus'));
  assert.equal(filtros.filter(({ nome }) => nome === 'PropostaSeguro').length, 2);
});


test('resumo da ficha não faz consultas aos produtos nem revela CPF', async () => {
  const { chamar, filtros } = fixture({ vinculado: 'cadastro-a', falhaFonte: 'Venda', statusFalha: 429 });
  const { status, body } = await chamar({ acao: 'resumo_cadastro' });
  assert.equal(status, 200);
  assert.equal(body.cliente.nome, 'Cliente de teste');
  assert.equal(body.cliente.cpf, undefined);
  assert.equal(body.produtos, undefined);
  assert.ok(!filtros.some(x => x.nome === 'Venda'));
});

test('limite de consultas mantém produtos encontrados e interrompe a busca nas outras fontes', async () => {
  const { chamar, filtros } = fixture({ vinculado: 'cadastro-a', falhaFonte: 'PropostaSeguro', statusFalha: 429 });
  const { status, body } = await chamar({ acao: 'produtos', cliente_id: 'cadastro-a' });
  assert.equal(status, 200);
  assert.equal(body.limite_atingido, true);
  assert.equal(body.consulta_parcial, true);
  assert.ok(body.produtos.some(p => p.instituicao === 'Consórcio Canopus'));
  assert.equal(filtros.filter(x => x.nome === 'PropostaSeguro').length, 1);
  assert.ok(!filtros.some(x => x.nome === 'Proposta' || x.nome === 'Oportunidade'));
});


test('resumo persistido é reutilizado e a invalidação busca o cadastro atualizado', async () => {
  const caso = fixture({ vinculado: 'cadastro-a' });
  const consultar = () => caso.chamar({ acao: 'produtos', cliente_id: 'cadastro-a' });
  assert.equal((await consultar()).body.produtos.length, 3);
  assert.ok(caso.cache().origens.includes('Venda:venda-a'));
  const consultas = () => caso.filtros.filter(x => x.nome === 'Venda').length;
  assert.equal(consultas(), 1);
  assert.equal((await consultar()).body.produtos.length, 3);
  assert.equal(consultas(), 1);
  caso.invalidar();
  assert.equal((await consultar()).body.produtos.length, 3);
  assert.equal(consultas(), 2);
});

test('uma consulta parcial não grava o resultado como resumo completo', async () => {
  const caso = fixture({ vinculado: 'cadastro-a', falhaFonte: 'PropostaSeguro', statusFalha: 429 });
  const { body } = await caso.chamar({ acao: 'produtos' });
  assert.equal(body.consulta_parcial, true);
  assert.equal(caso.cache().carregado_em, undefined);
});

const invalidarSource = await readFile(new URL('../base44/functions/invalidarResumoProdutosLead/entry.ts', import.meta.url), 'utf8');
const invalidarJs = stripTypeScriptTypes(invalidarSource.replace(/^import .*?\n/, 'const createClientFromRequest = req => req.base44;\n'));
const { default: invalidarResumo } = await import('data:text/javascript;base64,' + Buffer.from(invalidarJs).toString('base64'));

test('alteração de contrato invalida os resumos do vínculo atual e anterior', async () => {
  const operacoes = [];
  const req = role => ({
    json: async () => ({
      entidade: 'VendaFinanciamento', registro_id: 'detalhe', venda_base_id: 'venda',
      cliente_anterior_id: 'anterior', tipo_evento: 'update',
    }),
    base44: {
      auth: { me: async () => ({ role }) },
      asServiceRole: { entities: {
        VendaBase: { filter: async () => [{ cliente_id: 'atual' }] },
        ResumoProdutosLead: { updateMany: async (filtro, mudanca) => operacoes.push({ filtro, mudanca }) },
      } },
    },
  });
  assert.equal((await invalidarResumo(req('user'))).status, 403);
  assert.equal(operacoes.length, 0);
  assert.equal((await invalidarResumo(req('admin'))).status, 200);
  assert.deepEqual(operacoes[0].filtro.$or[1].cliente_id.$in, ['anterior', 'atual']);
  assert.deepEqual(operacoes[0].mudanca.$unset, { carregado_em: '' });
});

