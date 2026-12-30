import { atrasoValidacaoEnvio } from './filaEnvioStore.js';
import { iniciarAtividadeEnvio } from './atividadeEnvioWhatsapp.js';
// Transporte compartilhado: a API continua decidindo canal, permissões e responsável.
export function canalDapi(c) {
  return ['canal_atendimento','canal_preferencial','canal_origem','provider','tipo_conexao']
    .some(k => c?.[k] === 'dapi') ||
    (String(c?.instancia || '').trim().toUpperCase() === 'CRM JD' && c?.tipo_conexao !== 'meta_oficial');
}
export function destinatarioWhatsapp(c) {
  const wid = String(c?.whatsapp_id || '');
  return wid.endsWith('@g.us') || wid.endsWith('@broadcast') ? wid : c?.cliente_telefone;
}
function lerArquivo(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || '').split(',').pop());
    reader.onerror = () => reject(reader.error || new Error('Falha ao ler arquivo'));
    reader.readAsDataURL(file);
  });
}
export async function prepararMidia(client, conversa, arquivo, ler = lerArquivo) {
  if (!arquivo) return null;
  const { file, ...info } = arquivo;
  if (!file || info.base64) return info;
  const metadados = { ...info, nome: info.nome || file.name, tipo: info.tipo || file.type, tamanho: info.tamanho || file.size || 0 };
  if (canalDapi(conversa) && !String(metadados.tipo || '').startsWith('audio/')) {
    const upload = await client.integrations.Core.UploadFile({ file });
    if (!upload?.file_url) throw new Error('Não foi possível preparar o arquivo');
    return { ...metadados, url: upload.file_url, preuploaded_dapi: true };
  }
  return { ...metadados, base64: await ler(file) };
}
export function payloadWhatsapp({ conversa, empresaId, texto, arquivo, mensagemParaResponder, finalizarAposEnvio }) {
  return {
    conversa_id: conversa.id, mensagem_texto: texto || '',
    numero_cliente: destinatarioWhatsapp(conversa), empresa_id: empresaId, arquivo,
    ...(finalizarAposEnvio ? { finalizar_apos_envio: true } : {}),
    resposta_para_texto: mensagemParaResponder?.texto || null,
    resposta_para_nome: mensagemParaResponder ? (mensagemParaResponder.remetente === 'vendedor' ? (mensagemParaResponder.usuario_nome || 'Você') : (conversa.cliente_nome || 'Cliente')) : null,
    resposta_para_message_id: mensagemParaResponder?.whatsapp_message_id || null,
    resposta_para_id: mensagemParaResponder?.id || null,
  };
}
function aguardar(ms,signal){
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(new Error('Envio cancelado'));return;}
    const cancelar=()=>{clearTimeout(timer);reject(new Error('Envio cancelado'));};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancelar);resolve();},ms);
    signal?.addEventListener('abort',cancelar,{once:true});
  });
}
export async function enviarWhatsappDireto(client, input, { aoPreparar, aoEnviar, aoAguardarValidacao, signal, ler, esperar = aguardar } = {}) {
  let iniciado = false;
  const terminarAtividade=iniciarAtividadeEnvio();
  try {
    if (!input.conversa?.id || !destinatarioWhatsapp(input.conversa)) throw new Error('Conversa inválida');
    if (!input.texto?.trim() && !input.arquivo) throw new Error('Mensagem ou arquivo obrigatório');
    if (signal?.aborted) throw new Error('Envio cancelado');
    if (input.arquivo?.file && !input.arquivo.base64) aoPreparar?.();
    const arquivo = input.arquivo ? await prepararMidia(client,input.conversa,input.arquivo,ler) : null;
    if (signal?.aborted) throw new Error('Envio cancelado');
    const payload=payloadWhatsapp({ ...input, arquivo });
    // Só repetir quando a própria função garante que não chegou ao WhatsApp.
    // Mesmo payload, sem novo upload; nunca repetir timeout/erro ambíguo.
    for(let tentativa=0;;tentativa++){
      if(signal?.aborted) throw new Error('Envio cancelado');
      aoEnviar?.();
      iniciado=true;
      try{
        const resp=await client.functions.invoke('enviarMensagemWhatsapp',payload);
        if(!resp?.data?.success){
          const erro=new Error(resp?.data?.error || 'Erro ao enviar mensagem');
          erro.response=resp;throw erro;
        }
        return {...resp.data,arquivo_url:resp.data.arquivo_url||arquivo?.url||null};
      }catch(erro){
        const dados=erro?.response?.data;
        const status=erro?.response?.status ?? (dados?.codigo==='VALIDACAO_ENVIO_TEMPORARIA' && dados?.envio_iniciado===false ? 503 : undefined);
        const atraso=atrasoValidacaoEnvio(status,dados);
        if(atraso===null || tentativa>=2)throw erro;
        iniciado=false;
        aoAguardarValidacao?.();
        await esperar(Math.min(15000,atraso)+tentativa*500,signal);
      }
    }
  } catch (erro) {
    const status = Number(erro?.response?.status);
    const seguro = !iniciado || erro?.response?.data?.envio_iniciado === false || [400,401,403,404,409,413,422].includes(status);
    const falha = new Error(erro?.response?.data?.error || erro?.message || 'Falha no envio');
    falha.podeReenviar = seguro;
    if (!seguro) falha.message += ' — confirmação indisponível. Confira o histórico antes de enviar novamente.';
    throw falha;
  } finally { terminarAtividade(); }
}
