import {limpar} from './rekisMonitor.ts';
export const encerrada=(t:any)=>['concluido','arquivado','cancelado','finalizado','concluida','cancelada'].includes(t.status);
export function relogio(d=new Date()){
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Recife',year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));
 const hoje=p.year+'-'+p.month+'-'+p.day;
 const n=new Date(hoje+'T12:00:00Z');do{n.setUTCDate(n.getUTCDate()+1);}while([0,6].includes(n.getUTCDay()));
 return {hoje,proximo:n.toISOString().slice(0,10),util:['Mon','Tue','Wed','Thu','Fri'].includes(p.weekday),hora:Number(p.hour),minuto:Number(p.minute)};
}
export const prazo=(t:any)=>t.vencimento_em&&Number.isFinite(Date.parse(t.vencimento_em))?relogio(new Date(t.vencimento_em)).hoje:String(t.data_conclusao_prevista||'').slice(0,10);
export function atrasada(t:any,d=new Date()){
 return !encerrada(t)&&(t.vencimento_em&&Number.isFinite(Date.parse(t.vencimento_em))?Date.parse(t.vencimento_em)<d.getTime():!!prazo(t)&&prazo(t)<relogio(d).hoje);
}
export const critica=(t:any)=>['alta','urgente'].includes(t.prioridade)||t.prioridade_destaque===true;
export function pendente(t:any,d=new Date()){
 const p=prazo(t),hoje=relogio(d).hoje;
 return !encerrada(t)&&(atrasada(t,d)||p===hoje||(!p&&t.status==='a_fazer'));
}
export function paraAmanha(t:any,d=new Date()){
 const p=prazo(t);
 return !encerrada(t)&&(!p||p<=relogio(d).proximo);
}
export function responsaveis(t:any){
 let ids=[];try{const x=Array.isArray(t.responsaveis_ids)?t.responsaveis_ids:JSON.parse(t.responsaveis_ids||'[]');if(Array.isArray(x))ids=x;}catch{}
 return [...new Set([...ids,t.responsavel_principal_id].filter(x=>typeof x==='string'&&x))];
}
export const pertence=(t:any,c:any)=>responsaveis(t).some(id=>id===c.id||id===c.user_id);
const dataBr=(s:string)=>s?s.split('-').reverse().join('/'):'Sem prazo';
const titulo=(t:any)=>limpar(t.titulo||'Tarefa',120).replace(/https?:\/\/\S+/gi,'[link omitido]').replace(/[\r\n]+/g,' ').trim()||'Tarefa';
function orientar(t:any){
 const mapa={cliente:'Confirmar retorno do cliente.',banco:'Verificar retorno do banco.',administradora:'Cobrar retorno da administradora.',seguradora:'Verificar retorno da proteção/seguradora.',detran:'Verificar retorno do Detran.',cartorio:'Verificar retorno do cartório.',parceiro:'Confirmar retorno do parceiro.',equipe_interna:'Alinhar com a equipe interna.'};
 return mapa[t.pendencia_com]||'Revisar a pendência e definir a próxima ação.';
}
function linha(t:any,d:Date){
 return '• '+(critica(t)?'⚠️ ':'')+titulo(t)+' — '+(atrasada(t,d)?'ATRASADA · ':'')+dataBr(prazo(t))+(critica(t)?' · '+orientar(t):'');
}
const ordenar=(a:any,b:any,d:Date)=>Number(critica(b))-Number(critica(a))||Number(atrasada(b,d))-Number(atrasada(a,d))||(prazo(a)||'9999').localeCompare(prazo(b)||'9999')||String(a.id).localeCompare(String(b.id));
const rodape='\n\nVeja os detalhes no CRM: https://app.jdpromotora.com.br/Tarefas';
function secao(titulo:string,ts:any[],d:Date,concluidas=false){
 const ordenadas=ts.slice().sort((a,b)=>ordenar(a,b,d));
 return '\n\n*'+titulo+' ('+ts.length+')*\n'+(ts.length?ordenadas.slice(0,15).map(t=>concluidas?'• '+(limpar(t.titulo,100).replace(/https?:\/\/\S+/gi,'[link omitido]').replace(/[\r\n]+/g,' ')||'Tarefa'):linha(t,d)).join('\n')+(ts.length>15?'\n… e mais '+(ts.length-15)+' no CRM.':''):'Nenhuma.');
}
export function mensagemNova(c:any,t:any,d=new Date()){
 return '👋 '+String(c.nome||'').trim().split(/\s+/)[0]+', o Rekis da JD Promotora registrou uma nova tarefa para você.\n\n'+linha(t,d)+rodape;
}
export function digest(c:any,ts:any[],novas:any[],modo:string,d=new Date()){
 const {hoje,proximo}=relogio(d),n=String(c.nome||'').trim().split(/\s+/)[0]||'';
 if(modo==='resumo'){
   const feitas=ts.filter(t=>['concluido','arquivado','finalizado','concluida'].includes(t.status)&&String(t.data_conclusao_real||'').slice(0,10)===hoje);
   const fila=ts.filter(t=>paraAmanha(t,d));
   if(!feitas.length&&!fila.length)return '';
   return '📋 *Rekis | Fechamento do dia*\n'+n+', encerramos o expediente de '+dataBr(hoje)+'.'+secao('Concluídas hoje',feitas,d,true)+secao('Para o próximo dia útil — '+dataBr(proximo),fila,d)+'\n\nBom descanso! Retomamos no próximo expediente.'+rodape;
 }
 const abertas=ts.filter(t=>pendente(t,d)),vencidas=abertas.filter(t=>atrasada(t,d)),fazer=abertas.filter(t=>!atrasada(t,d)),novasFuturas=novas.filter(t=>!encerrada(t)&&!pendente(t,d));
 if(!abertas.length&&!novasFuturas.length)return '';
 return '🔔 *Rekis | Lembrete de tarefas*\n'+n+', confira suas prioridades de hoje.'+(vencidas.length?secao('Atrasadas',vencidas,d):'')+(fazer.length?secao('A fazer hoje',fazer,d):'')+(novasFuturas.length?secao('Novas tarefas agendadas',novasFuturas,d):'')+rodape;
}
