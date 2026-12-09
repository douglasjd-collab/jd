import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
export default async function(req: Request): Promise<Response> {
 try {
  const base44=createClientFromRequest(req);
  const user=await base44.auth.me().catch(e=>e.status===401?null:Promise.reject(e));
  if(user?.role!=='admin')return Response.json({error:'Acesso restrito'},{status:403});
  const body=await req.json().catch(()=>null);
  if(body?.mode!=='test')return Response.json({error:'Somente homologação fictícia. AFV desconectado.'},{status:400});
  const e=base44.entities;
  const result={created:0,unchanged:0};
  async function ensure(entity,query,data){
   const rows=await entity.filter(query);
   if(rows.length>1)throw new Error('Duplicidade existente: revisão necessária');
   if(rows.length){result.unchanged++;return;}
   await entity.create({...data,teste:true});result.created++;
  }
  try{
   await ensure(e.JDConnectCliente,{chave:'TESTE-001',teste:true},{chave:'TESTE-001',nome:'Cliente fictício'});
   await ensure(e.JDConnectVenda,{contrato:'TESTE-001',teste:true},{contrato:'TESTE-001',cliente:'Cliente fictício',produto:'Automóveis',credito:80000,cota:'',status_venda:'teste',status_documentos:'pendente'});
   for(const produto of ['Automóveis','Imóveis','Motocicletas']){
    const codigo='TESTE-'+produto;
    await ensure(e.JDConnectPlano,{codigo,grupo:'TESTE',prazo:60,teste:true},{codigo,grupo:'TESTE',prazo:60,produto,credito:60000,primeira_parcela:1200,taxa_administracao:20,reajuste:'IPCA',modalidade:'Integral',reserva:false,regras:'Exemplo fictício, não comercializar',parcelas:[{inicio:1,fim:60,valor:1200}]});
   }
   await e.JDConnectLog.create({teste:true,status:'concluido',mensagem:'Homologação: '+result.created+' novos; '+result.unchanged+' preservados.'});
   return Response.json({ok:true,...result});
  }catch(err){
   await e.JDConnectLog.create({teste:true,status:'erro',mensagem:'Falha na homologação; registros anteriores preservados.'}).catch(()=>{});
   return Response.json({error:'Falha na homologação; consulte o histórico.'},{status:500});
  }
 }catch(err){return Response.json({error:'Não foi possível executar a homologação.'},{status:500});}
}
