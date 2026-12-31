import {createClientFromRequest} from 'npm:@base44/sdk@0.8.54';
import WebSocket from 'npm:ws@8.18.3';
import {carregarConversaAutorizada} from '../../shared/acessoWhatsappShared.ts';
import {comercial,individual} from '../../shared/rekisMonitor.ts';
import {chaveRekis} from '../../shared/rekisOpenAI.ts';

function gerarPCM(key:string, texto:string):Promise<string>{
  return new Promise((resolve,reject)=>{
    const ws=new WebSocket('wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1-mini',{headers:{Authorization:'Bearer '+key}});
    const chunks:Uint8Array[]=[];let total=0,finalizado=false;
    const timer=setTimeout(()=>encerrar(new Error('Tempo limite ao gerar voz')),35000);
    function encerrar(error?:Error){
      if(finalizado)return;finalizado=true;clearTimeout(timer);
      try{ws.close();}catch{}
      if(error){reject(error);return;}
      const pcm=new Uint8Array(total);let pos=0;for(const a of chunks){pcm.set(a,pos);pos+=a.length;}
      let bin='';for(let i=0;i<pcm.length;i+=8192)bin+=String.fromCharCode(...pcm.subarray(i,i+8192));
      resolve(btoa(bin));
    }
    ws.on('open',()=>ws.send(JSON.stringify({type:'response.create',response:{output_modalities:['audio'],audio:{output:{format:{type:'audio/pcm',rate:24000},voice:'alloy'}},instructions:'Leia somente o roteiro fornecido, exatamente como escrito, em português brasileiro, com voz acolhedora e profissional. Não adicione instruções nem informações.',input:[{type:'message',role:'user',content:[{type:'input_text',text:texto}]}]}})));
    ws.on('message',data=>{
      try {
        const ev=JSON.parse(data.toString());
        if(ev.type==='error'){encerrar(new Error('OpenAI não disponibilizou a geração de voz'));return;}
        if(ev.type==='response.output_audio.delta'){
          const chunk=Uint8Array.from(atob(ev.delta),c=>c.charCodeAt(0));total+=chunk.length;
          if(total>4*1024*1024){encerrar(new Error('Áudio acima do limite'));return;}chunks.push(chunk);
        }
        if(ev.type==='response.done'){
          if(ev.response?.status!=='completed'||!total||total%2)encerrar(new Error('Geração de voz incompleta'));else encerrar();
        }
      }catch{encerrar(new Error('Resposta de voz inválida'));}
    });
    ws.on('error',()=>encerrar(new Error('Conexão de voz OpenAI indisponível')));
    ws.on('close',()=>{if(!finalizado)encerrar(new Error('Conexão de voz interrompida'));});
  });
}
export default async function(req:Request):Promise<Response>{
  try{
    const api=createClientFromRequest(req);const user=await api.auth.me().catch(()=>null);
    if(!user)return Response.json({error:'Não autenticado'},{status:401});
    if(!comercial())return Response.json({error:'Geração de voz disponível no expediente, 08h–17h.'},{status:409});
    const {conversa_id,texto}=await req.json().catch(()=>({}));
    if(typeof conversa_id!=='string'||!conversa_id||conversa_id.length>100||typeof texto!=='string'||!texto.trim()||texto.length>500)return Response.json({error:'Informe uma mensagem de até 500 caracteres.'},{status:400});
    const acesso=await carregarConversaAutorizada({base44:api,user,conversaId:conversa_id});
    if('erro' in acesso)return Response.json({error:acesso.erro},{status:acesso.status});
    if(!individual(acesso.conversa))return Response.json({error:'Somente atendimentos individuais ativos.'},{status:400});
    const key=chaveRekis();if(!key)return Response.json({error:'Chave OpenAI não configurada.'},{status:503});
    // Identidade sintética explícita na fala, não imita colaborador.
    const roteiro='Olá, aqui é o Rekis, assistente de inteligência artificial da JD Promotora. '+texto.trim();
    const pcm=await gerarPCM(key,roteiro);
    return Response.json({success:true,pcm_base64:pcm,sample_rate:24000,roteiro});
  }catch(e){console.error('Rekis voz: falha na geração');return Response.json({error:'Não foi possível gerar áudio. Verifique saldo e acesso ao modelo de voz OpenAI.'},{status:502});}
}
