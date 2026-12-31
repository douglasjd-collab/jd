import { limpar, rows } from './rekisMonitor.ts';
export const chaveRekis = () => Deno.env.get('OPENAI_API_KEY_AGENTES')?.trim() || Deno.env.get('OPENAI_API_KEY')?.trim();
const endpoint = 'https://api.openai.com/v1';
const LIMITE = 12 * 1024 * 1024;
export const audioSemTexto = (m: any) => m?.tipo_conteudo === 'audio' && (!String(m.texto||'').trim() || /^(?:[\p{P}\p{S}\s]*)(?:audio message|mensagem de [áa]udio|carregar [áa]udio|[áa]udio|voice message)(?:[\p{P}\p{S}\s]*)$/iu.test(String(m.texto||'').trim()));
export function urlAudioAutorizada(raw: string) {
  try {
    const u = new URL(raw);
    if(u.protocol !== 'https:' || u.username || u.password || u.port) return false;
    const appId = '6950a9860c8af0e2ff10fc9e';
    return (u.hostname === 'media.base44.com' && u.pathname.includes('/'+appId+'/')) ||
      (u.hostname === 'qtrypzzcjebvfcihiynt.supabase.co' && u.pathname.startsWith('/storage/v1/object/public/base44-prod/public/'+appId+'/'));
  } catch { return false; }
}
export function erroOpenAI(s: number) {
  return s===401?'Chave OpenAI recusada':s===403?'Modelo ou permissão indisponível':s===429?'Limite ou saldo OpenAI indisponível':s===404?'Modelo OpenAI indisponível':'Falha na integração OpenAI';
}
export async function transcreverRekis(m: any) {
  const key = chaveRekis(); if (!key) throw new Error('Chave OpenAI não configurada');
  if (!m.arquivo_url || !urlAudioAutorizada(m.arquivo_url)) throw new Error('Áudio ainda indisponível no armazenamento autorizado');
  if (Number(m.arquivo_tamanho)>LIMITE) throw new Error('Áudio acima do limite de análise automática');
  const r = await fetch(m.arquivo_url,{redirect:'error',signal:AbortSignal.timeout(15000)});
  if (!r.ok || !r.body || Number(r.headers.get('content-length'))>LIMITE) throw new Error('Áudio indisponível ou acima do limite');
  const reader=r.body.getReader();const parts=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>LIMITE){await reader.cancel();throw new Error('Áudio acima do limite');}parts.push(value);}
  if(!size)throw new Error('Áudio vazio');
  const type=String(m.mime_type||r.headers.get('content-type')||'').split(';')[0].toLowerCase();
  const path=new URL(m.arquivo_url).pathname.toLowerCase();
  const ext=type.includes('webm')?'webm':type.includes('mpeg')||type.includes('mp3')?'mp3':type.includes('mp4')||type.includes('m4a')?'m4a':type.includes('wav')?'wav':type.includes('ogg')||type.includes('opus')?'ogg':path.match(/\.(ogg|mp3|webm|wav|m4a|mp4)$/)?.[1];
  if(!ext)throw new Error('Formato de áudio não reconhecido');
  const form=new FormData();form.append('file',new Blob(parts,{type:'audio/'+(ext==='mp3'?'mpeg':ext)}),'audio.'+ext);form.append('model','gpt-transcribe');form.append('language','pt');
  const res=await fetch(endpoint+'/audio/transcriptions',{method:'POST',headers:{Authorization:'Bearer '+key},body:form,signal:AbortSignal.timeout(40000)});
  if(!res.ok)throw new Error(erroOpenAI(res.status));
  const json=await res.json();const txt=limpar(json.text,2000).trim();
  if(!txt)throw new Error('Áudio sem fala compreensível');return txt;
}
export async function analisarOpenAI(instructions: string, context: any, schema: any) {
  const key=chaveRekis();if(!key)throw new Error('Chave OpenAI não configurada');
  const r=await fetch(endpoint+'/responses',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model:'gpt-4.1-mini',store:false,max_output_tokens:1600,instructions,input:JSON.stringify(context),text:{format:{type:'json_schema',name:'rekis_analise',strict:true,schema:{...schema,additionalProperties:false}}}}),signal:AbortSignal.timeout(35000)});
  if(!r.ok)throw new Error(erroOpenAI(r.status));
  const j=await r.json();const t=(j.output||[]).filter(x=>x.type==='message').flatMap(x=>x.content||[]).filter(x=>x.type==='output_text').map(x=>x.text).join('');
  if(!t || j.status==='incomplete')throw new Error('Análise OpenAI incompleta');return JSON.parse(t);
}
export async function transcricoesSalvas(db: any,c: any) {
  const r=rows(await db.RekisMonitoramento.filter({empresa_id:c.empresa_id,conversa_id:c.id,connection_id:c.connection_id},{sort:'-data_mensagem',limit:30}));
  const mapa=new Map<string,string>();
  for(const p of r){try{for(const [k,v] of Object.entries(JSON.parse(p.transcricoes_json||'{}')))if(typeof v==='string'&&!mapa.has(k))mapa.set(k,v);}catch{}}
  return mapa;
}
