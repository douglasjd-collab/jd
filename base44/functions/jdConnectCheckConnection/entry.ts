import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
export default async function(req: Request): Promise<Response> {
 try {
  const base44=createClientFromRequest(req);
  const user=await base44.auth.me().catch(e=>e.status===401?null:Promise.reject(e));
  if(user?.role!=='admin')return Response.json({error:'Acesso restrito'},{status:403});
  const start = Date.now();
  try {
   const response=await fetch('https://afv.consorciocanopus.com.br/Sistema/',{method:'GET',redirect:'manual',signal:AbortSignal.timeout(10000)});
   const status=response.status;
   await response.body?.cancel();
   const message=status===401||status===403?'Acesso restrito pelo servidor; não prosseguir sem autorização.':status===429?'Limite de acesso; não repetir automaticamente.':status>=200&&status<400?'Servidor respondeu; autenticação ainda não testada.':'Servidor respondeu com erro.';
   return Response.json({status,ms:Date.now()-start,message});
  }catch(e){return Response.json({status:null,message:'Não foi possível estabelecer comunicação com o AFV.'});}
 }catch(e){return Response.json({error:'Falha na verificação'},{status:500});}
}
