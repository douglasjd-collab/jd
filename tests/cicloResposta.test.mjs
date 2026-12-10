import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ciclosDasConversas } from '../base44/shared/atendimentoAlertaShared.ts';
const msg = (id, conversa_id, segundos, remetente, extra = {}) => ({
  id, conversa_id, data_envio: new Date(segundos * 1000).toISOString(),
  remetente, status: 'enviada', tipo_conteudo: 'texto', ...extra
});
async function calcular(rows, vistas = new Map()) {
  const db = { MensagemWhatsapp: { filter: async (q, sort, n, skip) =>
    rows.filter(m => q.conversa_id.$in.includes(m.conversa_id))
      .sort((a,b) => b.data_envio.localeCompare(a.data_envio)).slice(skip, skip+n) } };
  return ciclosDasConversas(db, 'empresa', ['fatima','joao'], vistas);
}
test('celular, CRM, leitura, duplicatas e eventos atrasados por conversa', async () => {
  const rows = [msg('a','fatima',10,'vendedor'), msg('b','fatima',20,'cliente',{whatsapp_message_id:'b'}),
    msg('eco','fatima',20,'cliente',{whatsapp_message_id:'b'}), msg('c','fatima',21,'cliente'),
    msg('d','joao',30,'vendedor',{status:'entregue'}), msg('e','joao',25,'cliente'),
    msg('f','fatima',28,'vendedor',{status:'erro'}), msg('g','fatima',29,'vendedor',{status:'pendente'}),
    msg('h','fatima',31,'vendedor',{usuario_nome:'Campanha'}), msg('i','fatima',32,'vendedor',{tipo_conteudo:'reaction'})];
  let r = await calcular(rows);
  assert.equal(r.get('fatima').naoVistas,2);
  assert.equal(r.get('joao').naoVistas,0);
  assert.equal(r.get('joao').aguardando_desde,null);
  r = await calcular(rows,new Map([['fatima',21000]]));
  assert.equal(r.get('fatima').naoVistas,0);
  assert.ok(r.get('fatima').aguardando_desde);
});
test('carrega páginas seguintes sem perder mensagens de outra conversa', async () => {
  const rows=Array.from({length:505},(_,i)=>msg(String(i),'fatima',100+i,'cliente'));
  rows.push(msg('antiga','joao',4,'cliente'),msg('resposta','joao',6,'vendedor'));
  const r=await calcular(rows);
  assert.equal(r.get('fatima').naoVistas,505);
  assert.equal(r.get('joao').naoVistas,0);
});
