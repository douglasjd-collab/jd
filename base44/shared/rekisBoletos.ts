import {rows,comercial,individual,limpar} from './rekisMonitor.ts';
import {carregarAcessoWhatsapp,nivelNaConexao} from './acessoWhatsappShared.ts';
import {enviarDapiDireto} from './dapiEnvioShared.ts';
import {conexaoInterna,CONEXAO_REKIS} from './rekisNotificacoes.ts';
import {telefoneTesteIA} from './escopoTesteIA.ts';

// Escopo aprovado: as duas linhas da JD em que as três atendentes têm acesso.
const EMPRESA='699696c2c9f5bffc2e67402b';
const CANAIS=new Set(['6afe4455f2b7e0a226ee5c6e','6afe4455300e325d0579fdd4']);
const ATENDENTES=['6aea1e97513f560c46670baa','6a284faf4e2fb970fdd9103f','699bdc6eb77368119281c599']; // Brenda, Kamilly, Eduarda: ambas as modalidades.
const INICIO='2026-12-31T17:58:00.000Z';
export const normalizar=(s:any)=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
export function pedidoBoleto(texto:any){
  const t=normalizar(texto);
  if(!/\bboletos?\b/.test(t))return null;
  // Excluir dúvidas, pagamentos já feitos, recusas, reclamações e pedidos múltiplos/duvidosos.
  if(/\b(?:nao|nunca|cancelar|cancele|fraude|golpe|falso|contesta(?:r|cao|ndo)?|reclama(?:r|cao|ndo)?|comprovante|estorno|paguei|pagou|pago|ja recebi|ja tenho|ja mand(?:ei|ou)|ja envi(?:ei|ou)|chegou|recebi|recebeu|valor do|quanto|quando vence|qual.*vencimento)\b/.test(t)||/\b(?:financiamento|emprestimo|consignado|cartao|energia|luz)\b/.test(t))return null;
  const pedido=/\b(?:envia|enviar|envie|manda|mandar|mande|passa|passar|passe|solicito|solicitar|segunda via|2[ªa] via)\b/.test(t)||/\b(?:preciso|quero|gostaria)(?:\s+de|\s+do|\s+da)?\s+(?:(?:o|um|meu)\s+)?boleto\b/.test(t)||/^(?:oi[,. ]*|bom dia[,. ]*|boa tarde[,. ]*)?(?:meu\s+)?boletos?\s*(?:vencido|atualizado)?\s*(?:por favor)?[?!. ]*$/.test(t);
  if(!pedido)return null;
  const cons=/\b(?:consorcio|canopus|cota|grupo)\b/.test(t);
  const prot=/\b(?:protecao|premium|abn|protege|veicular|seguro)\b/.test(t);
  if(cons&&prot)return null;
  return prot?'protecao':cons?'consorcio':'geral';
}
export function respostaBoleto(nome:any,agora=new Date()){
  const h=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/Recife',hour:'2-digit',hourCycle:'h23'}).format(agora));
  const primeiro=String(nome||'').trim().split(/\s+/)[0];
  const valido=/^[\p{L}][\p{L}'’-]{1,29}$/u.test(primeiro)&&!/^(cliente|contato|desconhecido|whatsapp|sem|novo|user)$/i.test(primeiro);
  const n=valido?primeiro.charAt(0).toLocaleUpperCase('pt-BR')+primeiro.slice(1).toLocaleLowerCase('pt-BR'):'';
  return (h<12?'Bom dia':'Boa tarde')+(n?', '+n:'')+'! Vou te enviar sim, só um momento, por favor.';
}
const numero=(v:any)=>{let n=String(v||'').replace(/\D/g,'');if(n.length===10||n.length===11)n='55'+n;return /^55\d{10,11}$/.test(n)?n:'';};
const idWa=(r:any)=>r?.success&&r?.data?.success!==false?(r.data?.data?.messageId||r.data?.messageId||null):null;
const historico=(v:any)=>{try{const a=JSON.parse(v||'[]');return Array.isArray(a)?a:[];}catch{return [];}};
const matchCount=(r:any)=>Number(r?.updated??r?.modified_count??r?.n??0);
function elegivel(c:any,conn:any){
  return comercial()&&individual(c)&&c.empresa_id===EMPRESA&&CANAIS.has(c.connection_id)&&conn?.id===c.connection_id&&conn.empresa_id===EMPRESA&&conn.provider_type==='dapi'&&conn.is_active===true&&conn.status==='conectado'&&c.status==='ativa'&&!c.ia_atendendo&&!c.transferencia_ativa_user_id&&!c.atendimento_transferido_para_id&&!(c.responsavel_id&&Date.parse(c.responsavel_expira_em)>Date.now())&&!!numero(c.cliente_telefone);
}
// Apenas mensagens novas do cliente; o método também confere estado e destinatário imediatamente antes dos efeitos externos.
export async function atenderBoleto(api:any,atual:any,cOriginal:any,ultima:any,transcricao:any){
  const db=api.asServiceRole.entities;
  const setor=pedidoBoleto(transcricao||ultima?.texto);
  if(!setor||ultima?.id!==atual.mensagem_id||ultima.remetente!=='cliente'||!['texto','audio'].includes(ultima.tipo_conteudo)||Date.parse(atual.data_mensagem)<Date.parse(INICIO)||!Number.isFinite(Date.parse(atual.data_mensagem)))return null;
  if(atual.acao_boleto_json)return {etapa:'revisao',motivo:'Execução de boleto já iniciada; confira o histórico antes de repetir.'};
  if(cOriginal.empresa_id!==EMPRESA||!CANAIS.has(cOriginal.connection_id))return null;
  const c=await db.ConversaWhatsapp.get(cOriginal.id);
  const conn=await db.WhatsappConnection.get(c.connection_id);
  if(!elegivel(c,conn))return {etapa:'revisao',motivo:'Conversa já atendida, conexão indisponível ou fora do escopo de envio.'};
  // Não disputar o atendimento de contatos que já participam do teste de outros agentes.
  if(telefoneTesteIA(c.cliente_telefone)){
    const outros=rows(await db.AgenteIARegistro.filter({empresa_id:EMPRESA,tipo:'agente'},{limit:50}));
    if(outros.some(a=>{try{const d=JSON.parse(a.dados_json||'{}');return d.ativo===true&&Array.isArray(d.connection_ids)&&d.connection_ids.includes(c.connection_id);}catch{return false;}}))return {etapa:'revisao',motivo:'Outro agente de IA está habilitado para este contato de teste.'};
  }
  // Fila única, sem separar por produto: validar cada atendente e escolher a menos ocupada.
  const validacoes=await Promise.allSettled(ATENDENTES.map(async id=>{
    const d=await db.Colaborador.get(id);
    if(!d||d.empresa_id!==EMPRESA||d.status!=='ativo'||!d.user_id||d.user_id==='pending')return null;
    const tel=numero(d.telefone);
    if(!tel||tel===numero(c.cliente_telefone))return null;
    const acesso=await carregarAcessoWhatsapp({db,user:{id:d.user_id},empresaId:EMPRESA});
    if(acesso.erroLeitura||nivelNaConexao(acesso,c.connection_id)==='sem_acesso')return null;
    return d;
  }));
  const disponiveis=validacoes.flatMap(x=>x.status==='fulfilled'&&x.value?[x.value]:[]);
  if(!disponiveis.length)return {etapa:'revisao',motivo:'Nenhuma das três atendentes está habilitada para a instância de origem.'};
  const ids=disponiveis.map(d=>d.id);
  const [abertas,avisosRecentes]=await Promise.all([
    db.ConversaWhatsapp.filter({empresa_id:EMPRESA,status:'ativa',$or:[{atendimento_transferido_para_id:{$in:ids}},{responsavel_id:{$in:ids},responsavel_expira_em:{$gt:new Date().toISOString()}}]},{sort:'-updated_date',limit:500}),
    db.AvisoTransferenciaAtendimento.filter({empresa_id:EMPRESA,destino_colaborador_id:{$in:ids},transferido_por_nome:'Rekis IA'},{sort:'-created_date',limit:100})
  ]);
  const carga=new Map(ids.map(id=>[id,0])),ultimo=new Map(ids.map(id=>[id,0]));
  for(const a of rows(abertas)){const id=a.atendimento_transferido_para_id||a.responsavel_id;if(carga.has(id))carga.set(id,carga.get(id)+1);}
  for(const a of rows(avisosRecentes)){const id=a.destino_colaborador_id,ts=Date.parse(a.created_date)||0;if(ultimo.has(id)&&ts>ultimo.get(id))ultimo.set(id,ts);}
  const destino=disponiveis.sort((a,b)=>carga.get(a.id)-carga.get(b.id)||ultimo.get(a.id)-ultimo.get(b.id)||ATENDENTES.indexOf(a.id)-ATENDENTES.indexOf(b.id))[0];
  const telefone=numero(destino.telefone);
  const recentes=rows(await db.MensagemWhatsapp.filter({empresa_id:EMPRESA,conversa_id:c.id},{sort:'-created_date',limit:5})).filter(m=>!m.apagada&&!m.excluida&&m.status!=='erro');
  if(recentes[0]?.id!==ultima.id||recentes[0]?.remetente!=='cliente'||c.ultimo_remetente==='vendedor'||!comercial())return {etapa:'revisao',motivo:'Conversa mudou antes da transferência.'};
  const h=historico(c.transferencias_json);
  if(h.some(x=>x.rekis_mensagem_id===ultima.id||(ultima.whatsapp_message_id&&x.rekis_whatsapp_message_id===ultima.whatsapp_message_id)))return {etapa:'revisao',motivo:'Pedido já transferido.'};
  const tipo=setor==='protecao'?'Boleto de proteção veicular':setor==='consorcio'?'Boleto de consórcio':'Boleto (produto a confirmar)';
  const base={etapa:'iniciando',setor,destino:destino.nome,request_id:ultima.id,cliente_resposta:'pendente',aviso_crm:'pendente',aviso_whatsapp:'pendente'};
  const salvar=async(p:any)=>{Object.assign(base,p);await db.RekisMonitoramento.update(atual.id,{acao_boleto_json:JSON.stringify(base)});};
  // Reserva persistente: uma falha de confirmação não pode produzir um segundo envio.
  await salvar({});
  const registro={tipo:'transferencia',autor_id:'rekis',autor_nome:'Rekis IA',data:new Date().toISOString(),motivo:tipo,rekis_mensagem_id:ultima.id,rekis_whatsapp_message_id:ultima.whatsapp_message_id||null,origem_connection_id:c.connection_id,origem_responsavel_id:c.responsavel_id||null,origem_responsavel_nome:c.responsavel_nome||null,destino_colaborador_id:destino.id,destino_user_id:destino.user_id,destino_nome:destino.nome,destino_connection_id:c.connection_id};
  const campos={ia_atendendo:false,responsavel_id:destino.id,responsavel_nome:destino.nome,responsavel_user_id:destino.user_id,usuario_responsavel_id:destino.id,usuario_responsavel_nome:destino.nome,usuario_responsavel_user_id:destino.user_id,responsavel_expira_em:null,atendimento_transferido_para_id:destino.id,status:'ativa',instancia:conn.session_id,provider:'dapi',tipo_conexao:'dapi',canal_origem:'dapi',locked_provider:true,acesso_pontual_user_ids_json:JSON.stringify([String(destino.user_id)]),transferencia_ativa_user_id:destino.user_id,transferencia_origem:{colaborador_id:c.responsavel_id||c.usuario_responsavel_id||null,user_id:c.responsavel_user_id||c.usuario_responsavel_user_id||null,nome:c.responsavel_nome||c.usuario_responsavel_nome||''},transferencias_json:JSON.stringify([...h,registro].slice(-100))};
  // Atribuir primeiro, atomicamente: não prometer um encaminhamento que não possa ser realizado.
  if(!comercial()||matchCount(await db.ConversaWhatsapp.updateMany({id:c.id,empresa_id:EMPRESA,connection_id:c.connection_id,status:'ativa',transferencia_ativa_user_id:{$in:[null,'']},...(c.updated_date?{updated_date:c.updated_date}:{})},{$set:campos}))!==1){await salvar({etapa:'revisao',motivo:'Atendimento mudou antes da atribuição.'});return base;}
  await salvar({etapa:'transferido'});
  const resposta=respostaBoleto(c.cliente_nome);
  try{
    const novas=rows(await db.MensagemWhatsapp.filter({empresa_id:EMPRESA,conversa_id:c.id},{sort:'-created_date',limit:3})).filter(m=>!m.apagada&&!m.excluida&&m.status!=='erro');
    if(comercial()&&novas[0]?.id===ultima.id){
      await salvar({cliente_resposta:'enviando'});
      const envio=await enviarDapiDireto(conn,'sendText',numero(c.cliente_telefone),resposta,{});
      const wa=idWa(envio);
      if(wa){
        // Confirmação do provedor primeiro; nunca reenviar por erro ao gravar o histórico.
        await salvar({cliente_resposta:'enviada',whatsapp_message_id:String(wa)});
        const agora=new Date().toISOString();
        const eco=rows(await db.MensagemWhatsapp.filter({empresa_id:EMPRESA,conversa_id:c.id,whatsapp_message_id:String(wa)},{limit:1}));
        const dados={empresa_id:EMPRESA,conversa_id:c.id,remetente:'vendedor',usuario_nome:'IA • Rekis',tipo_conteudo:'texto',texto:resposta,provider:'dapi',whatsapp_message_id:String(wa),status:'enviada',data_envio:agora};
        if(eco[0])await db.MensagemWhatsapp.update(eco[0].id,dados);else await db.MensagemWhatsapp.create(dados);
        // Se houve nova mensagem ou eco do provedor, não sobrescrever a última mensagem.
        if(c.data_ultima_mensagem)await db.ConversaWhatsapp.updateMany({id:c.id,empresa_id:EMPRESA,connection_id:c.connection_id,transferencia_ativa_user_id:destino.user_id,data_ultima_mensagem:c.data_ultima_mensagem},{$set:{ultima_mensagem:resposta,data_ultima_mensagem:agora,ultimo_remetente:'vendedor'}});
      }else await salvar({cliente_resposta:'sem_confirmacao'});
    }else await salvar({cliente_resposta:'nao_enviada'});
  }catch{if(base.cliente_resposta!=='enviada')await salvar({cliente_resposta:'sem_confirmacao'}).catch(()=>{});}
  // Mesmo que a resposta ao cliente falhe, o responsável deve receber o pedido.
  let aviso:any;
  try{
    aviso=await db.AvisoTransferenciaAtendimento.create({empresa_id:EMPRESA,conversa_id:c.id,connection_id:c.connection_id,destino_user_id:destino.user_id,destino_colaborador_id:destino.id,destino_nome:destino.nome,cliente_nome:c.cliente_nome||'',cliente_telefone:c.cliente_telefone||'',ultima_mensagem:tipo,transferido_por_id:'rekis',transferido_por_nome:'Rekis IA',status:'pendente'});
    await salvar({aviso_crm:'criado',aviso_id:aviso.id});
  }catch{await salvar({aviso_crm:'falha'}).catch(()=>{});}
  if(comercial()){
    try{
      const central=await conexaoInterna(db);
      await salvar({aviso_whatsapp:'enviando',aviso_connection_id:CONEXAO_REKIS});
      const mensagem='🔔 Atendimento transferido pelo Rekis\nCliente: '+limpar(c.cliente_nome||'Contato',60)+'\nSolicitação: '+tipo+'\n'+(base.cliente_resposta==='enviada'?'Resposta inicial enviada ao cliente.':'Confira a resposta ao cliente no histórico.')+'\nAtender: https://app.jdpromotora.com.br/BatePapo?conversa_id='+c.id;
      const envio=await enviarDapiDireto(central,'sendText',telefone,mensagem,{});
      if(idWa(envio)){await salvar({aviso_whatsapp:'enviado'});if(aviso)await db.AvisoTransferenciaAtendimento.update(aviso.id,{whatsapp_enviado_em:new Date().toISOString()});}
      else{await salvar({aviso_whatsapp:'sem_confirmacao'});if(aviso)await db.AvisoTransferenciaAtendimento.update(aviso.id,{whatsapp_erro:'D-API não confirmou a notificação. Confira manualmente.'});}
    }catch{if(base.aviso_whatsapp!=='enviado'){await salvar({aviso_whatsapp:'sem_confirmacao',aviso_connection_id:CONEXAO_REKIS}).catch(()=>{});if(aviso)await db.AvisoTransferenciaAtendimento.update(aviso.id,{whatsapp_erro:'Instância J D Promotora indisponível ou envio sem confirmação. Confira manualmente.'}).catch(()=>{});}}
  }else await salvar({aviso_whatsapp:'fora_expediente'});
  await salvar({etapa:'concluido'});return base;
}
