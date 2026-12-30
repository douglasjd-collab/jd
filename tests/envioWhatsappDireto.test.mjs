import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enviarWhatsappDireto } from '../src/components/chat/envioWhatsappDireto.js';
const conversa = {id:'c',cliente_telefone:'5587999999999',cliente_nome:'Cliente',tipo_conexao:'dapi'};
const base = { conversa, empresaId:'e',texto:'Oi' };
function fake(result = {success:true,message_id:'m',whatsapp_id:'w'}) {
  const chamadas = [];
  const client = { functions:{invoke: async (nome,payload) => {chamadas.push([nome,payload]);return {data:result};}},
    integrations:{Core:{UploadFile:async ({file})=>{chamadas.push(['upload',file]);return {file_url:'https://storage.example/a'};}}}};
  return { client,chamadas };
}
test('texto invoca imediatamente, uma vez, sem upload nem forçar canal', async () => {
  const {client,chamadas}=fake();
  const etapas=[];
  const promise=enviarWhatsappDireto(client,base,{aoPreparar:()=>etapas.push('preparar'),aoEnviar:()=>etapas.push('enviar')});
  assert.equal(chamadas.length,1);
  assert.deepEqual(etapas,['enviar']);
  assert.equal((await promise).message_id,'m');
  assert.equal(chamadas[0][1].conversa_id,'c');
  assert.equal(chamadas[0][1].numero_cliente,conversa.cliente_telefone);
  assert.equal('forcar_api' in chamadas[0][1],false);
});
test('PDF DAPI usa um upload e URL, grupo e resposta preservados',async()=>{
  const {client,chamadas}=fake();
  await enviarWhatsappDireto(client,{...base,conversa:{...conversa,whatsapp_id:'123@g.us'}, arquivo:{file:{size:50},nome:'a.pdf',tipo:'application/pdf'},mensagemParaResponder:{id:'r',whatsapp_message_id:'wr',texto:'antes',remetente:'cliente'}});
  assert.equal(chamadas.length,2);assert.equal(chamadas[0][0],'upload');
  const p=chamadas[1][1];assert.equal(p.numero_cliente,'123@g.us');assert.equal(p.arquivo.preuploaded_dapi,true);
  assert.equal(p.arquivo.url,'https://storage.example/a');assert.equal(p.resposta_para_id,'r');assert.equal('file' in p.arquivo,false);
});
test('áudio e Meta usam base64; finalização preservada',async()=>{
  for (const [conv,tipo] of [[conversa,'audio/mpeg'],[{...conversa,tipo_conexao:'meta_oficial'},'application/pdf']]){
    const {client,chamadas}=fake();
    await enviarWhatsappDireto(client,{...base,conversa:conv,arquivo:{file:{size:5},nome:'a',tipo},finalizarAposEnvio:true},{ler:async()=> 'YWJj'});
    assert.equal(chamadas.length,1);assert.equal(chamadas[0][1].arquivo.base64,'YWJj');assert.equal(chamadas[0][1].finalizar_apos_envio,true);
  }
});
test('falha temporária não reenvia automaticamente; erro incerto bloqueia reenvio',async()=>{
  const {client,chamadas}=fake();
  client.functions.invoke=async()=>{chamadas.push('invoke');throw Object.assign(new Error('limite'),{response:{status:429,data:{envio_iniciado:false,error:'Validação temporária'}}});};
  await assert.rejects(()=>enviarWhatsappDireto(client,base),e=>e.podeReenviar===true);
  assert.equal(chamadas.length,1);
  client.functions.invoke=async()=>{throw new Error('timeout');};
  await assert.rejects(()=>enviarWhatsappDireto(client,base),e=>e.podeReenviar===false);
});
test('cancelamento durante preparação impede chamada de envio',async()=>{
  const {client,chamadas}=fake();const ctrl=new AbortController();
  await assert.rejects(()=>enviarWhatsappDireto(client,{...base,arquivo:{file:{size:1},tipo:'audio/mpeg'}},{signal:ctrl.signal,ler:async()=>{ctrl.abort();return 'a';}}),/cancelado/);
  assert.equal(chamadas.length,0);
});
const validacao=(status=503)=>Object.assign(new Error('temporária'),{response:{status,data:{codigo:'VALIDACAO_ENVIO_TEMPORARIA',envio_iniciado:false,aguardar_segundos:2}}});
test('validação temporária comprovada é repetida sem preparar mídia de novo',async()=>{
  const {client,chamadas}=fake();let n=0;const etapas=[];
  client.functions.invoke=async(nome,payload)=>{chamadas.push([nome,payload]);if(++n===1)throw validacao();return {data:{success:true,message_id:'ok'}};};
  const r=await enviarWhatsappDireto(client,{...base,arquivo:{file:{size:2},tipo:'application/pdf',nome:'a.pdf'}},{esperar:async(ms)=>{assert.equal(ms,2000);},aoAguardarValidacao:()=>etapas.push('validação'),aoEnviar:()=>etapas.push('enviar')});
  assert.equal(r.message_id,'ok');assert.deepEqual(etapas,['enviar','validação','enviar']);assert.equal(chamadas.length,3);assert.equal(chamadas[1][1],chamadas[2][1]);
});
test('validação persistente tem limite; erro ambíguo depois de tentativa não repete',async()=>{
  const {client}=fake();let n=0;client.functions.invoke=async()=>{n++;throw validacao(429);};
  await assert.rejects(()=>enviarWhatsappDireto(client,base,{esperar:async()=>{}}),e=>e.podeReenviar===true);assert.equal(n,3);
  n=0;client.functions.invoke=async()=>{if(++n===1)throw validacao();throw new Error('timeout');};
  await assert.rejects(()=>enviarWhatsappDireto(client,base,{esperar:async()=>{}}),e=>e.podeReenviar===false);assert.equal(n,2);
});
test('cancelar durante espera de validação não inicia nova tentativa',async()=>{
  const {client}=fake();const ctrl=new AbortController();let n=0;client.functions.invoke=async()=>{n++;throw validacao();};
  await assert.rejects(()=>enviarWhatsappDireto(client,base,{signal:ctrl.signal,esperar:async()=>ctrl.abort()}),/cancelado/);assert.equal(n,1);
});
