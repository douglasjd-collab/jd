import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

async function carregar(nome) {
  return readFile(new URL('../base44/shared/' + nome + '.ts', import.meta.url), 'utf8');
}
const modulo = fonte => 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(fonte)).toString('base64');
const shared = await import(modulo((await carregar('atendimentoCelularShared'))
  .replace('./reaberturaConversaShared.ts', modulo(await carregar('reaberturaConversaShared')))));
const conexao = { id: 'douglas', empresa_id: 'jd', profile_name: 'J D Promotora - Douglas', colaborador_celular_id: 'douglas-colab' };
const douglas = { id: 'douglas-colab', user_id: 'douglas-user', nome: 'Douglas Rocha' };
const anterior = { id: 'paulo', connection_id: 'douglas', responsavel_id: 'eduarda', responsavel_nome: 'Maria Eduarda',
  data_ultima_mensagem: '2026-12-16T16:10:00Z' };
const enviadoEm = '2026-12-16T16:11:00Z';

test('resposta do celular substitui a atribuição automática pelo titular configurado', () => {
  const dados = shared.camposAtendimentoDoCelular(anterior, conexao, douglas, enviadoEm);
  assert.equal(dados.responsavel_nome, 'Douglas Rocha');
  assert.equal(dados.usuario_responsavel_id, douglas.id);
  assert.equal(dados.responsavel_user_id, douglas.user_id);
  assert.equal(shared.camposAutorDoCelular(douglas).atendente_nome, 'Douglas Rocha');
});

test('envio antigo mantém o responsável atual, e uma transferência ativa mantém a atribuição', () => {
  assert.equal(shared.camposAtendimentoDoCelular(anterior, conexao, douglas, '2026-12-16T16:00:00Z'), null);
  assert.deepEqual(shared.camposAtendimentoDoCelular({ ...anterior, atendimento_transferido_para_id: 'camille' }, conexao, douglas, enviadoEm), {});
  assert.deepEqual(shared.camposAtendimentoDoCelular({ ...anterior, transferencia_ativa_user_id: 'camille' }, conexao, douglas, enviadoEm), {});
  assert.equal(shared.camposAtendimentoDoCelular(anterior, {}, null, enviadoEm).responsavel_nome, 'Maria Eduarda');
});

test('transferência simultânea é preservada na tentativa seguinte', async () => {
  const atualizacoes = [];
  const db = { ConversaWhatsapp: {
    updateMany: async (filtro, dados) => {
      atualizacoes.push({ filtro, campos: dados.$set });
      return { updated: atualizacoes.length === 1 ? 0 : 1 };
    },
    get: async () => ({ ...anterior, updated_date: 'nova', atendimento_transferido_para_id: 'camille' }),
  } };
  await shared.atualizarAtendimentoDoCelular(db, { ...anterior, updated_date: 'antiga' }, conexao, douglas, 'teste', enviadoEm);
  assert.equal(atualizacoes[0].campos.responsavel_nome, 'Douglas Rocha');
  assert.equal(atualizacoes[1].filtro.updated_date, 'nova');
  assert.equal(atualizacoes[1].campos.responsavel_nome, undefined);
});

