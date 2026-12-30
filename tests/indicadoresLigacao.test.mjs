import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aplicarRecebimento,aplicarConfirmacao,recebimentoValido} from '../src/components/chat/indicadoresConversa.js';
import {calcularEstadoAtendimento,ciclosDasConversas,marcadorConversa,ehChamadaRecebida} from '../base44/shared/atendimentoAlertaShared.ts';
const t=n=>new Date(n*1000).toISOString();
const mensagem=(id,conversa_id,seg,remetente,extra={})=>({id,conversa_id,data_envio:t(seg),remetente,status:'entregue',tipo_conteudo:'texto',...extra});
const chamada=mensagem('call','a',20,'cliente',{texto:'📞 Chamada de voz recebida'});
test('só resolução explícita encerra chamada; mensagens posteriores reabrem espera',()=>{
  assert.equal(ehChamadaRecebida(chamada),true);
  assert.equal(calcularEstadoAtendimento([chamada]).aguardando_desde,t(20));
  assert.equal(calcularEstadoAtendimento([chamada],t(20)).aguardando_desde,null);
  assert.equal(calcularEstadoAtendimento([chamada],t(20)).atendimento_iniciado_em,null);
  assert.equal(calcularEstadoAtendimento([mensagem('nova','a',21,'cliente'),chamada],t(20)).aguardando_desde,t(21));
  assert.notEqual(marcadorConversa({id:'a',ultima_mensagem:'📞 Chamada de voz recebida'}),marcadorConversa({id:'a',ultima_mensagem:'📞 Chamada de voz recebida',resolucao_ligacao_ate:t(20)}));
});
test('nota antiga exata e vinculada resolve somente a ligação; nota negativa e privada não resolvem',async()=>{
  const mensagens=[chamada,mensagem('nova','a',21,'cliente')];
  const nota={conversa_id:'a',mensagem_referencia_id:'call',visibilidade:'interna',texto:'Resolvido por ligação.',created_date:t(30)};
  const db={MensagemWhatsapp:{filter:async()=>mensagens},NotaConversa:{filter:async()=>[nota]}};
  let r=await ciclosDasConversas(db,'e',['a']);
  assert.equal(r.get('a').aguardando_desde,t(21));
  assert.equal(r.get('a').naoVistas,1);
  nota.texto='Não resolvido por ligação.';
  r=await ciclosDasConversas(db,'e',['a']);assert.equal(r.get('a').aguardando_desde,t(20));assert.equal(r.get('a').naoVistas,2);
  nota.texto='Resolvido por ligação.'; nota.visibilidade='privada';
  r=await ciclosDasConversas(db,'e',['a']); assert.equal(r.get('a').aguardando_desde,t(20));
});
test('recebimento muda só seu card e leitura conserva pendência',()=>{
  const inicial={naoVisualizadas:{b:3},pendentes:{}};
  const m=mensagem('x','a',10,'cliente');
  assert.equal(recebimentoValido(m),true);
  const novo=aplicarRecebimento(inicial,m);
  assert.equal(novo.naoVisualizadas.a,1);assert.equal(novo.naoVisualizadas.b,3);
  const lido=aplicarConfirmacao(novo,'a',t(10),'leitura',0);
  assert.equal(lido.naoVisualizadas.a,0);assert.equal(lido.pendentes.a.quantidade,1);
  assert.equal(aplicarRecebimento(lido,m),lido);
});
test('resposta ou resolução antiga não apaga mensagem mais recente',()=>{
  let s=aplicarRecebimento({naoVisualizadas:{},pendentes:{}},mensagem('x','a',25,'cliente'));
  s=aplicarConfirmacao(s,'a',t(20),'ligacao');
  assert.equal(s.naoVisualizadas.a,1);assert.equal(s.pendentes.a.quantidade,1);
  s=aplicarConfirmacao(s,'a',t(30),'resposta');
  assert.equal(s.naoVisualizadas.a,0);assert.equal(s.pendentes.a.quantidade,0);
});
