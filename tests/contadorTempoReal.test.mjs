import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aplicarRecebimento,aplicarContagemServidor,aplicarConfirmacao,estadoIndicador,contagemCobreResumo} from '../src/components/chat/indicadoresConversa.js';
import {criarFilaContadores} from '../src/components/chat/filaContadores.js';
const t=n=>new Date(n*1000).toISOString();
const c=(seg,remetente='cliente')=>({id:'c',status:'ativa',data_ultima_mensagem:t(seg),ultimo_remetente:remetente});
const m=(id,seg)=>({id,conversa_id:'c',data_envio:t(seg),remetente:'cliente',tipo_conteudo:'audio'});
const vazio=()=>({naoVisualizadas:{},pendentes:{}});
const ref=(seg,extra={})=>({ultima_cliente:t(seg),ultima_evento:t(seg),...extra});
const estado=(s,conv)=>estadoIndicador(conv,s.naoVisualizadas.c,s.pendentes.c);
test('Cícero: dois áudios, nenhum aberto, verde 2; leitura real muda para laranja',()=>{
  let s=aplicarContagemServidor(vazio(),c(10,'vendedor'),0,0,{ultima_humana:t(10),ultima_evento:t(10)});
  s=aplicarRecebimento(s,m('a',20));s=aplicarRecebimento(s,m('b',30));
  assert.deepEqual(estado(s,c(30)),{quantidade:2,verde:true,leituraConfirmada:false});
  s=aplicarContagemServidor(s,c(30),2,1,ref(30));
  s=aplicarConfirmacao(s,'c',t(30),'leitura',0);
  assert.deepEqual(estado(s,c(30)),{quantidade:0,verde:false,leituraConfirmada:true});
  assert.equal(s.pendentes.c.quantidade,1);
});
test('dois áudios no mesmo segundo e fora de ordem incrementam imediatamente',()=>{
  let s=aplicarRecebimento(vazio(),m('a',30));
  s=aplicarRecebimento(s,m('b',30));s=aplicarRecebimento(s,m('c',29));
  assert.equal(s.naoVisualizadas.c,3);assert.equal(s.pendentes.c.ultimaRecebidaEm,t(30));
});
test('contagem desconhecida nunca é lida; resumo novo exibe verde provisório e resposta antiga não apaga',()=>{
  assert.equal(estado(vazio(),c(30)).leituraConfirmada,false);
  let s=aplicarContagemServidor(vazio(),c(20),0,1,ref(20,{vista_ate:t(20)}));
  assert.equal(estado(s,c(30)).verde,true);assert.equal(estado(s,c(30)).leituraConfirmada,false);
  assert.equal(contagemCobreResumo(c(30),ref(20)),false);
  assert.equal(aplicarContagemServidor(s,c(30),0,1,ref(20)),s);
  s=aplicarContagemServidor(s,c(30),2,1,ref(30));
  assert.equal(s.naoVisualizadas.c,2);
  assert.equal(aplicarRecebimento(s,m('a',30)),s);
});
// Relógio virtual para evitar aguardar segundos e testar corridas de I/O.
function relogio(){let time=1000,id=0;const timers=new Map();return {agora:()=>time,agendar:(fn,ms)=>{timers.set(++id,{fn,ate:time+ms});return id;},cancelar:i=>timers.delete(i),async avancar(ms){const fim=time+ms;while(true){const next=[...timers].filter(([,x])=>x.ate<=fim).sort((a,b)=>a[1].ate-b[1].ate)[0];if(!next)break;time=next[1].ate;timers.delete(next[0]);next[1].fn();await Promise.resolve();await Promise.resolve();}time=fim;await Promise.resolve();}};}
test('novidade passa na frente da consulta histórica pendente e invalida resposta antiga',async()=>{
  const clock=relogio(), chamadas=[], aplicadas=[];
  const fila=criarFilaContadores({...clock,visivel:()=>true,consultar:ids=>new Promise(resolve=>chamadas.push({ids,resolve})),receber:(data,ids,atual)=>{aplicadas.push(...ids.filter(atual).map(id=>[id,data]));return [];}});
  fila.adicionar(['c','historico']);await clock.avancar(180);
  fila.adicionar(['c'],true);await clock.avancar(75);
  assert.deepEqual(chamadas.map(x=>x.ids),[['c','historico'],['c']]);
  chamadas[1].resolve(2);await clock.avancar(1);chamadas[0].resolve(0);await clock.avancar(1);
  assert.deepEqual(aplicadas,[['c',2],['historico',0]]);fila.parar();
});
test('falha temporária tenta de novo automaticamente e mensagem nova não espera o retry',async()=>{
  const clock=relogio(), chamadas=[];let tentativas=0;
  const fila=criarFilaContadores({...clock,visivel:()=>true,consultar:async ids=>{chamadas.push(ids);if(ids.includes('c')&&++tentativas===1)throw Error('503');return {};},receber:()=>[]});
  fila.adicionar(['c'],true);await clock.avancar(75);
  fila.adicionar(['nova'],true);await clock.avancar(75);assert.deepEqual(chamadas,[['c'],['nova']]);
  await clock.avancar(1000);assert.deepEqual(chamadas,[['c'],['nova'],['c']]);fila.parar();
});

test('lote histórico que falha não vira dezenas de chamadas urgentes; envio pausa novas consultas',async()=>{
  const clock=relogio(), chamadas=[];let pode=true;
  const fila=criarFilaContadores({...clock,visivel:()=>pode,consultar:async ids=>{chamadas.push(ids);if(chamadas.length===1)throw Error('503');return {};},receber:()=>[]});
  const ids=Array.from({length:40},(_,i)=>String(i));fila.adicionar(ids);await clock.avancar(180);
  pode=false;fila.adicionar(['novo'],true);await clock.avancar(10000);assert.equal(chamadas.length,1);
  pode=true;fila.retomar();await clock.avancar(75);assert.deepEqual(chamadas[1],['novo']);
  await clock.avancar(30000);assert.deepEqual(chamadas[2],ids);fila.parar();
});
