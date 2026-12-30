import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const carregarModulo = async (path, imports = {}) => {
  let fonte = await readFile(new URL(path, import.meta.url), 'utf8');
  for (const [original, substituto] of Object.entries(imports)) {
    fonte = fonte.replace(original, substituto);
  }
  const js = stripTypeScriptTypes(fonte);
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
};

const sharedPath = '../base44/shared/acessoWhatsappShared.ts';
const shared = await carregarModulo(sharedPath);
const sharedImport = 'data:text/javascript;base64,' + Buffer.from(
  stripTypeScriptTypes(await readFile(new URL(sharedPath, import.meta.url), 'utf8'))
).toString('base64');
const { default: transferir } = await carregarModulo(
  '../base44/functions/transferirAtendimentoWhatsapp/entry.ts',
  {
    "import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';":
      'const createClientFromRequest = (req) => req.base44;',
    '../../shared/acessoWhatsappShared.ts': sharedImport,
  }
);

test('acesso parcial exige transferência ativa na instância correta', async () => {
  const acesso = {
    mapa: { douglas: 'transferidas', propria: 'todas', privada: 'sem_acesso' },
    identidades: ['camille'], irrestrito: false,
  };
  assert.equal(shared.podeAcessarConversa(acesso, {
    connection_id: 'douglas', transferencia_ativa_user_id: 'camille', status: 'encerrada',
  }), true);
  assert.equal(shared.podeAcessarConversa(acesso, {
    connection_id: 'douglas', usuario_responsavel_id: 'camille',
  }), false);
  assert.equal(shared.podeAcessarConversa(acesso, {
    connection_id: 'privada', transferencia_ativa_user_id: 'camille',
  }), false);
  assert.equal(shared.podeAcessarConversa(acesso, {
    connection_id: 'douglas', transferencia_ativa_user_id: 'outro',
  }), false);
  assert.equal(shared.podeAcessarConversa(acesso, { connection_id: 'propria' }), true);
  assert.equal(shared.podeAcessarConversa({ ...acesso, erroLeitura: true }, {
    connection_id: 'propria',
  }), false);
});

test('transferência, repasse e devolução preservam conexão e restringem acesso', async () => {
  const pessoas = {
    douglas: { id: 'douglas', user_id: 'u-douglas', empresa_id: 'jd', nome: 'Douglas', status: 'ativo' },
    camille: { id: 'camille', user_id: 'u-camille', empresa_id: 'jd', nome: 'Camille', status: 'ativo' },
    colega: { id: 'colega', user_id: 'u-colega', empresa_id: 'jd', nome: 'Colega', status: 'ativo' },
    bloqueado: { id: 'bloqueado', user_id: 'u-bloqueado', empresa_id: 'jd', nome: 'Bloqueado', status: 'ativo' },
  };
  const conversa = { id: 'tiago', empresa_id: 'jd', connection_id: 'origem', instancia: 'rocha', status: 'ativa' };
  const permissoes = { 'u-douglas': 'todas', 'u-camille': 'transferidas', 'u-colega': 'transferidas', 'u-bloqueado': 'sem_acesso' };
  const db = {
    ConversaWhatsapp: {
      get: async () => ({ ...conversa }),
      updateMany: async (filtro, { $set }) => {
        const anterior = filtro.transferencia_ativa_user_id;
        const atual = conversa.transferencia_ativa_user_id ?? null;
        if (typeof anterior === 'string' ? anterior !== atual : !anterior.$in.includes(atual)) {
          return { updated: 0 };
        }
        Object.assign(conversa, $set);
        return { updated: 1 };
      },
    },
    Colaborador: {
      get: async (id) => pessoas[id],
      filter: async ({ user_id }) => Object.values(pessoas).filter(p => p.user_id === user_id),
    },
    PermissaoWhatsappColaborador: {
      filter: async ({ colaborador_user_id }) => [
        { connection_id: 'origem', nivel_acesso: permissoes[colaborador_user_id] },
        { connection_id: 'outro', nivel_acesso: 'todas' },
      ],
    },
    WhatsappConnection: {
      get: async () => ({ is_active: true, provider_type: 'dapi', empresa_id: 'jd', session_id: 'rocha' }),
    },
    AvisoTransferenciaAtendimento: { create: async () => ({ id: 'aviso' }) },
  };
  const executar = (autor, campos) => transferir({
    json: async () => ({ conversa_id: conversa.id, ...campos }),
    base44: {
      auth: { me: async () => ({ id: pessoas[autor].user_id, empresa_id: 'jd' }) },
      asServiceRole: { entities: db },
    },
  });

  assert.equal((await executar('douglas', { colaborador_id: 'bloqueado' })).status, 403);
  assert.equal((await executar('douglas', { colaborador_id: 'camille' })).status, 200);
  assert.equal(conversa.connection_id, 'origem');
  assert.equal(conversa.instancia, 'rocha');
  assert.equal(conversa.transferencia_ativa_user_id, 'u-camille');
  assert.equal(conversa.responsavel_expira_em, null);

  conversa.status = 'encerrada';
  assert.equal((await executar('camille', { colaborador_id: 'colega' })).status, 200);
  assert.equal(conversa.connection_id, 'origem');
  assert.equal(conversa.transferencia_ativa_user_id, 'u-colega');
  assert.equal((await executar('camille', { acao: 'devolver' })).status, 403);

  assert.equal((await executar('colega', { acao: 'devolver' })).status, 200);
  assert.equal(conversa.transferencia_ativa_user_id, '');
  assert.equal(conversa.responsavel_user_id, 'u-douglas');
  assert.equal(conversa.connection_id, 'origem');
});



test('ficha valida a autorização no próprio canal, sem depender da matriz inteira', async () => {
  let nivel_acesso = 'todas';
  let chamadas = 0;
  const conversa = { id: 'chat', empresa_id: 'empresa', connection_id: 'douglas' };
  const db = {
    ConversaWhatsapp: { get: async () => conversa },
    Colaborador: { filter: async () => [] },
    PermissaoWhatsappColaborador: {
      filter: async (filtro) => {
        chamadas++;
        assert.equal(filtro.connection_id, 'douglas');
        assert.equal(filtro.colaborador_user_id, 'atendente');
        return [{ nivel_acesso }];
      },
    },
  };
  const opcoes = {
    base44: { asServiceRole: { entities: db } },
    user: { id: 'atendente', empresa_id: 'empresa' },
    conversaId: 'chat',
    consultarCanalDireto: true,
  };
  assert.equal((await shared.carregarConversaAutorizada(opcoes)).conversa, conversa);
  nivel_acesso = 'transferidas';
  assert.equal((await shared.carregarConversaAutorizada(opcoes)).status, 403);
  conversa.transferencia_ativa_user_id = 'atendente';
  assert.equal((await shared.carregarConversaAutorizada(opcoes)).conversa, conversa);
  nivel_acesso = 'sem_acesso';
  assert.equal((await shared.carregarConversaAutorizada(opcoes)).status, 403);
  assert.equal((await shared.carregarConversaAutorizada({ ...opcoes, user: { id: 'atendente', empresa_id: 'outra' } })).status, 403);
  assert.equal(chamadas, 4);
  db.PermissaoWhatsappColaborador.filter = async () => { throw new Error('Indisponível'); };
  assert.equal((await shared.carregarConversaAutorizada(opcoes)).status, 503);
});


test('fila só repete uma validação temporária que aconteceu antes do envio', async () => {
  const { atrasoValidacaoEnvio } = await import('../src/components/chat/filaEnvioStore.js');
  const resposta = { codigo: 'VALIDACAO_ENVIO_TEMPORARIA', envio_iniciado: false, aguardar_segundos: 10 };
  assert.equal(atrasoValidacaoEnvio(429, resposta), 10000);
  assert.equal(atrasoValidacaoEnvio(503, { ...resposta, aguardar_segundos: 2 }), 2000);
  assert.equal(atrasoValidacaoEnvio(403, resposta), null);
  assert.equal(atrasoValidacaoEnvio(503, { ...resposta, envio_iniciado: true }), null);
  assert.equal(atrasoValidacaoEnvio(503, {}), null);
  assert.equal(atrasoValidacaoEnvio(undefined, resposta), null);
});

test('envio usa leitura autenticada da conversa e da permissão atual sem consumir a cota de serviço',async()=>{
  const conversa={id:'chat',empresa_id:'empresa',connection_id:'douglas'};
  let nivel='todas',servico=0;
  const db={ConversaWhatsapp:{get:async()=>{servico++;throw Error('429');}},PermissaoWhatsappColaborador:{filter:async()=>{servico++;throw Error('429');}}};
  const entities={ConversaWhatsapp:{get:async()=>conversa},PermissaoWhatsappColaborador:{filter:async f=>{assert.equal(f.connection_id,'douglas');assert.equal(f.colaborador_user_id,'atendente');return [{nivel_acesso:nivel}];}}};
  const opcoes={base44:{entities,asServiceRole:{entities:db}},user:{id:'atendente',empresa_id:'empresa'},conversaId:'chat',consultarCanalDireto:true};
  assert.equal((await shared.carregarConversaAutorizada(opcoes)).conversa,conversa);
  nivel='sem_acesso';assert.equal((await shared.carregarConversaAutorizada(opcoes)).status,403);
  assert.equal((await shared.carregarConversaAutorizada({...opcoes,user:{id:'atendente',empresa_id:'outra'}})).status,403);
  assert.equal(servico,0);
});
