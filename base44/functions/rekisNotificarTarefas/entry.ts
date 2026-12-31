import {createClientFromRequest} from 'npm:@base44/sdk@0.8.54';
import {rows,comercial} from '../../shared/rekisMonitor.ts';
import {EMPRESA_REKIS as EMPRESA,CONEXAO_REKIS as CONEXAO,conexaoInterna,telefoneInterno,idConfirmacao} from '../../shared/rekisNotificacoes.ts';
import {encerrada,relogio,pertence,mensagemNova,digest} from '../../shared/rekisTarefas.ts';
import {enviarDapiDireto} from '../../shared/dapiEnvioShared.ts';

const count=(r:any)=>Number(r?.updated??r?.modified_count??r?.n??0);
const permitido=(modo:string,d=new Date())=>{const p=relogio(d);return p.util&&(modo==='resumo'?p.hora===17&&p.minuto<15:modo==='nova'?comercial(d):[8,10,13,16].includes(p.hora)&&p.minuto<15);};
async function paginar(e:any,f:any){
 const resultado:any[]=[];let cursor='';
 for(let i=0;i<100;i++){
  const lote=rows(await e.filter({...f,...(cursor?{id:{$gt:cursor}}:{})},{sort:'id',limit:200}));
  if(!lote.length)return resultado;
  resultado.push(...lote);
  const ultimo=String(lote[lote.length-1]?.id||'');if(!ultimo||ultimo===cursor)throw Error('Paginação incompleta');
  cursor=ultimo;
  if(lote.length<200)return resultado;
 }
 throw Error('Limite de paginação excedido');
}
async function reservar(db:any,chave:string,dados:any){
 const e=db.RekisAvisoTarefa;
 let existentes=rows(await e.filter({empresa_id:EMPRESA,chave},{sort:'created_date',limit:50}));
 if(!existentes.length){await e.create({empresa_id:EMPRESA,connection_id:CONEXAO,chave,status:'pendente',...dados});existentes=rows(await e.filter({empresa_id:EMPRESA,chave},{sort:'created_date',limit:50}));}
 return existentes.sort((a,b)=>String(a.created_date).localeCompare(String(b.created_date))||String(a.id).localeCompare(String(b.id)))[0];
}
async function enviar(db:any,c:any,a:any,msg:string,modo:string){
 if(!a||a.status!=='pendente'||!permitido(modo))return false;
 const tel=telefoneInterno(c.telefone);if(!tel)return false;
 let conn;try{conn=await conexaoInterna(db);}catch{await db.RekisAvisoTarefa.update(a.id,{motivo:'Instância J D Promotora indisponível'});return false;}
 if(!permitido(modo)||count(await db.RekisAvisoTarefa.updateMany({id:a.id,status:'pendente'},{$set:{status:'enviando'}}))!==1)return false;
 try{
  const r=await enviarDapiDireto(conn,'sendText',tel,msg,{});
  const id=idConfirmacao(r);if(!id){await db.RekisAvisoTarefa.update(a.id,{status:'sem_confirmacao',motivo:'D-API não confirmou o envio; não repetir automaticamente'});return false;}
  await db.RekisAvisoTarefa.update(a.id,{status:'enviado',whatsapp_message_id:String(id),enviado_em:new Date().toISOString(),motivo:''});return true;
 }catch{await db.RekisAvisoTarefa.updateMany({id:a.id,status:'enviando'},{$set:{status:'sem_confirmacao',motivo:'Falha ou envio incerto; não repetir automaticamente'}}).catch(()=>{});return false;}
}
export default async function(req:Request):Promise<Response>{
 try{
  const api=createClientFromRequest(req),user=await api.auth.me().catch(()=>null);
  if(!user)return Response.json({error:'Não autenticado'},{status:401});
  if(user.role!=='admin')return Response.json({error:'Sem permissão'},{status:403});
  const {modo,tarefa_id}=await req.json().catch(()=>({}));
  if(!['nova','pendencias','resumo'].includes(modo))return Response.json({error:'Modo inválido'},{status:400});
  if(modo!=='nova'&&!permitido(modo))return Response.json({skip:'fora do horário programado'});
  const db=api.asServiceRole.entities,d=new Date(),p=relogio(d);
  const colaboradores=(await paginar(db.Colaborador,{empresa_id:EMPRESA,status:'ativo'})).filter(c=>telefoneInterno(c.telefone));
  // Não enviar para números compartilhados por responsáveis diferentes: exigir cadastro inequívoco.
  const contagem=new Map();for(const c of colaboradores){const n=telefoneInterno(c.telefone);contagem.set(n,(contagem.get(n)||0)+1);}
  const ativos=colaboradores.filter(c=>contagem.get(telefoneInterno(c.telefone))===1);
  let enviados=0;
  if(modo==='nova'){
   if(typeof tarefa_id!=='string'||!tarefa_id)return Response.json({error:'Tarefa inválida'},{status:400});
   const t=await db.Tarefa.get(tarefa_id).catch(()=>null);
   if(!t||t.empresa_id!==EMPRESA||encerrada(t))return Response.json({skip:'fora do escopo'});
   // Evento de criação recente apenas, não dispara por tarefas históricas.
   const idade=Date.now()-Date.parse(t.created_date);
   if(!Number.isFinite(idade)||idade>86400000||idade< -60000)return Response.json({skip:'evento antigo'});
   for(const c of ativos.filter(c=>pertence(t,c))){
    const a=await reservar(db,'nova:'+t.id+':'+c.id,{colaborador_id:c.id,tarefa_id:t.id,tipo:'nova'});
    if(await enviar(db,c,a,mensagemNova(c,t,d),'nova'))enviados++;
   }
   return Response.json({success:true,enviados});
  }
  const [tarefas,fila]=await Promise.all([
   paginar(db.Tarefa,{empresa_id:EMPRESA,$or:[{status:{$nin:['concluido','arquivado','cancelado','finalizado','concluida','cancelada']}},{data_conclusao_real:p.hoje}]}),
   modo==='pendencias'?paginar(db.RekisAvisoTarefa,{empresa_id:EMPRESA,tipo:'nova',status:'pendente'}):Promise.resolve([])
  ]);
  const porId=new Map(tarefas.map(t=>[t.id,t]));
  const executar=async(c:any)=>{
   if(!permitido(modo))return;
   const minhas=tarefas.filter(t=>pertence(t,c));
   const daFila=fila.filter(a=>a.colaborador_id===c.id);
   const novas=daFila.map(a=>porId.get(a.tarefa_id)).filter(t=>t&&!encerrada(t)&&pertence(t,c));
   for(const a of daFila.filter(a=>!novas.some(t=>t.id===a.tarefa_id)))await db.RekisAvisoTarefa.updateMany({id:a.id,status:'pendente'},{$set:{status:'ignorado',motivo:'Tarefa finalizada ou não mais atribuída'}});
   const msg=digest(c,minhas,novas,modo,d);if(!msg)return;
   const chave=modo+':'+p.hoje+':'+p.hora+':'+c.id;
   const a=await reservar(db,chave,{tipo:modo,colaborador_id:c.id});
   if(await enviar(db,c,a,msg,modo)){
    enviados++;
    if(modo==='pendencias')for(const f of daFila.filter(a=>novas.some(t=>t.id===a.tarefa_id)))await db.RekisAvisoTarefa.updateMany({id:f.id,status:'pendente'},{$set:{status:'enviado',motivo:'Incluída no lembrete programado',enviado_em:new Date().toISOString()}});
   }
  };
  let erros=0;for(let i=0;i<ativos.length;i+=4){const rs=await Promise.allSettled(ativos.slice(i,i+4).map(executar));erros+=rs.filter(x=>x.status==='rejected').length;}
  return Response.json({success:true,enviados,erros,modo,instancia:CONEXAO});
 }catch(e){console.error('Rekis tarefas',e?.status||'erro');return Response.json({error:'Falha no processamento de tarefas'},{status:500});}
}
