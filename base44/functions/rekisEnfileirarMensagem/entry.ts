import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import {rows,individual,operacional,canalPrincipal} from '../../shared/rekisMonitor.ts';
export default async function(req: Request): Promise<Response> {
  try {
    const api=createClientFromRequest(req);
    const user=await api.auth.me().catch(e=>e.status===401?null:Promise.reject(e));
    if(!user)return Response.json({error:'Não autenticado'},{status:401});
    if(user.role!=='admin')return Response.json({error:'Sem permissão'},{status:403});
    const {mensagem_id}=await req.json().catch(()=>({}));
    if(typeof mensagem_id!=='string'||!mensagem_id||mensagem_id.length>100)return Response.json({error:'Mensagem inválida'},{status:400});
    const db=api.asServiceRole.entities;
    const m=await db.MensagemWhatsapp.get(mensagem_id).catch(e=>e.status===404?null:Promise.reject(e));
    if(!m||m.remetente!=='cliente'||m.status==='erro'||m.excluida||m.apagada||!m.conversa_id)return Response.json({skip:'não recebida'});
    const c=await db.ConversaWhatsapp.get(m.conversa_id).catch(e=>e.status===404?null:Promise.reject(e));
    if(!individual(c)||m.empresa_id!==c.empresa_id)return Response.json({skip:'conversa fora do escopo'});
    const conn=await db.WhatsappConnection.get(c.connection_id).catch(e=>e.status===404?null:Promise.reject(e));
    if(!conn||conn.empresa_id!==c.empresa_id||conn.is_active===false)return Response.json({skip:'canal fora do escopo'});
    // Linhas de colaboradores: somente contexto de negócio explícito ou vínculo CRM.
    if(!canalPrincipal(c,conn)&&!c.cliente_id&&!operacional(m.texto)){
      const tarefas=rows(await db.Tarefa.filter({empresa_id:c.empresa_id,conversa_id:c.id},{limit:10}));
      if(!tarefas.some(t=>!['concluido','arquivado','cancelado','finalizado'].includes(t.status)))return Response.json({skip:'sem contexto operacional'});
    }
    const ja=rows(await db.RekisMonitoramento.filter({empresa_id:c.empresa_id,mensagem_id:m.id},{limit:1}));
    if(ja.length)return Response.json({skip:'já enfileirada'});
    await db.RekisMonitoramento.create({empresa_id:c.empresa_id,conversa_id:c.id,connection_id:c.connection_id,mensagem_id:m.id,data_mensagem:m.data_envio||m.created_date||new Date().toISOString(),status:'pendente',tentativas:0});
    return Response.json({success:true,enfileirada:1});
  } catch(e){console.error('Rekis fila',e?.status||'erro');return Response.json({error:'Falha ao registrar fila Rekis'},{status:500});}
}