import {createClientFromRequest} from 'npm:@base44/sdk@0.8.54';
import {carregarConversaAutorizada} from '../../shared/acessoWhatsappShared.ts';
import {rows,comercial} from '../../shared/rekisMonitor.ts';
export default async function(req:Request):Promise<Response>{
  try {
    const api=createClientFromRequest(req);
    const user=await api.auth.me().catch(e=>e.status===401?null:Promise.reject(e));
    if(!user)return Response.json({error:'Não autenticado'},{status:401});
    const {conversa_id}=await req.json().catch(()=>({}));
    if(typeof conversa_id!=='string'||!conversa_id||conversa_id.length>100)return Response.json({error:'Conversa inválida'},{status:400});
    const acesso=await carregarConversaAutorizada({base44:api,user,conversaId:conversa_id});
    if('erro' in acesso)return Response.json({error:acesso.erro},{status:acesso.status});
    const c=acesso.conversa;
    const db=api.asServiceRole.entities;
    const filtro={empresa_id:c.empresa_id,conversa_id:c.id,connection_id:c.connection_id};
    const [ar,pr]=await Promise.all([db.RekisMonitoramento.filter({...filtro,status:'analisado'},{sort:'-data_mensagem',limit:1}),db.RekisMonitoramento.filter({...filtro,status:{$in:['pendente','processando','erro']}},{sort:'-created_date',limit:1})]);
    const a=rows(ar)[0],p=rows(pr)[0];
    let analise=null;try{if(a?.analise_json)analise=JSON.parse(a.analise_json);}catch{}
    return Response.json({analise,analisado_em:a?.analisado_em||null,data_mensagem:a?.data_mensagem||null,mensagens_analisadas:a?.mensagens_analisadas||0,pendente:!!p&&(!a||Date.parse(p.data_mensagem)>Date.parse(a.data_mensagem)),em_expediente:comercial()});
  }catch{return Response.json({error:'Monitoramento indisponível'},{status:500});}
}