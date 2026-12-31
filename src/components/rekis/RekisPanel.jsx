import React, { useState, useEffect } from 'react';
import { X, Sparkles, ClipboardList, Users, MessageSquare, RefreshCw, Loader2, Clock, CheckCircle2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { encodeFloat32ToMp3 } from '@/utils/converterAudioParaMp3';
import { enviarWhatsappDireto } from '@/components/chat/envioWhatsappDireto';
import RekisAvatar from './RekisAvatar';

const fechado = t => ['concluido','arquivado','cancelado','finalizado'].includes(t.status);
const prioridade = { baixa:'Baixa', media:'Média', alta:'Alta', urgente:'Urgente' };
function prazo(t) {
  const hoje = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Recife',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  return t.vencimento_em ? new Date(t.vencimento_em).getTime() < Date.now() : !!t.data_conclusao_prevista && t.data_conclusao_prevista < hoje;
}
export default function RekisPanel({ conversa, tarefas = [], onClose, onDraft, onNewTask, onTransfer, onSaveNote }) {
  const [analiseManual,setAnalise] = useState(null);
  const [comando,setComando] = useState('');
  const [loading,setLoading] = useState(false);
  const [saving,setSaving] = useState(false);
  const [erro,setErro] = useState('');
  const [contagemManual,setContagem] = useState(null);
  const [voz,setVoz] = useState(null);
  const [gerandoVoz,setGerandoVoz] = useState(false);
  const [enviandoVoz,setEnviandoVoz] = useState(false);
  const [envioIncerto,setEnvioIncerto] = useState(false);
  const queryClient = useQueryClient();
  useEffect(()=>()=>{if(voz?.url) URL.revokeObjectURL(voz.url);},[voz]);
  const gerarVoz = async (texto) => {
    if(gerandoVoz||enviandoVoz||!texto?.trim())return;
    setGerandoVoz(true);setVoz(null);setEnvioIncerto(false);
    try {
      const r=await base44.functions.invoke('rekisGerarVoz',{conversa_id:conversa.id,texto:texto.slice(0,500)});
      if(!r.data?.success||!r.data.pcm_base64)throw new Error(r.data?.error||'Áudio indisponível.');
      const bin=atob(r.data.pcm_base64);const bytes=Uint8Array.from(bin,c=>c.charCodeAt(0));
      const dv=new DataView(bytes.buffer);const samples=new Float32Array(bytes.length/2);
      for(let i=0;i<samples.length;i++)samples[i]=dv.getInt16(i*2,true)/32768;
      const {blob,base64:mp3}=await encodeFloat32ToMp3(samples,r.data.sample_rate);
      setVoz({url:URL.createObjectURL(blob),base64:mp3,tamanho:blob.size,roteiro:r.data.roteiro});
    }catch(e){toast.error(e?.response?.data?.error||e.message||'Falha ao gerar voz.');}
    finally{setGerandoVoz(false);}
  };
  const enviarVoz = async () => {
    if(!voz||enviandoVoz||envioIncerto||!window.confirm('Enviar o áudio do Rekis para este cliente no WhatsApp?'))return;
    const local = new Intl.DateTimeFormat('en-US',{timeZone:'America/Recife',weekday:'short',hour:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
    const p=Object.fromEntries(local.map(x=>[x.type,x.value]));
    if(!['Mon','Tue','Wed','Thu','Fri'].includes(p.weekday)||Number(p.hour)<8||Number(p.hour)>=17){toast.error('Envio de voz do Rekis somente das 08h às 17h.');return;}
    setEnviandoVoz(true);
    try{
      await enviarWhatsappDireto(base44,{conversa,empresaId:conversa.empresa_id,texto:'',arquivo:{base64:voz.base64,tipo:'audio/mpeg',nome:'rekis.mp3',tamanho:voz.tamanho}});
      toast.success('Áudio encaminhado ao WhatsApp.');setVoz(null);
      queryClient.invalidateQueries({queryKey:['mensagens-whatsapp',conversa.id]});
    }catch(e){if(!e.podeReenviar)setEnvioIncerto(true);toast.error(e.message||'Falha no envio de áudio.');}
    finally{setEnviandoVoz(false);}
  };
  const monitor = useQuery({queryKey:['rekis-monitoramento',conversa.id],queryFn:async()=>{const r=await base44.functions.invoke('rekisConsultarMonitoramento',{conversa_id:conversa.id});return r.data;},refetchInterval:30000,staleTime:15000,retry:1});
  const automatico = monitor.data;
  const analise = analiseManual || automatico?.analise || null;
  const contagem = analiseManual ? contagemManual : automatico;
  const abertas = tarefas.filter(t => !fechado(t));
  const atrasadas = abertas.filter(prazo);
  const analisar = async (comandoAtual='') => {
    if (loading) return;
    setLoading(true); setErro('');
    try {
      const res=await base44.functions.invoke('rekisAnalisarConversa',{conversa_id:conversa.id,comando:comandoAtual});
      if(!res.data?.analise) throw new Error(res.data?.error || 'Resposta indisponível.');
      setAnalise(res.data.analise); setContagem(res.data);
    } catch(e) { setErro(e?.response?.data?.error || e.message || 'Erro ao analisar.'); }
    finally { setLoading(false); }
  };
  const salvarNota = async () => {
    if(saving || !analise?.observacao || !window.confirm('Registrar esta observação sugerida como nota interna da conversa?')) return;
    setSaving(true);
    try { await onSaveNote(analise.observacao); toast.success('Observação registrada.'); } catch(e) { toast.error('Não foi possível registrar a observação.'); } finally {setSaving(false);}
  };
  return <aside className="absolute inset-y-0 right-0 z-20 flex w-full max-w-[420px] flex-col overflow-hidden border-l border-slate-200 bg-white shadow-xl md:relative md:w-[360px] md:shrink-0 lg:w-[390px]" aria-label="Rekis IA">
    <header className="flex shrink-0 items-center gap-3 bg-[#10353C] px-4 py-3 text-white">
      <RekisAvatar className="h-16 w-16" />
      <div className="min-w-0 flex-1"><h2 className="text-lg font-bold">Rekis IA</h2><p className="text-xs text-emerald-200">Assistente operacional JD Promotora</p></div>
      <button type="button" onClick={onClose} aria-label="Fechar Rekis" className="rounded-lg p-2 hover:bg-white/10"><X size={20}/></button>
    </header>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
      <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800"><Clock size={14}/> Expediente: 08h–17h, dias úteis</div>
        <p className="mt-2 text-sm text-slate-700">Analiso textos e áudios autorizados. Pedidos claros de boleto nas instâncias JD e Douglas são respondidos e distribuídos entre Brenda, Kamilly e Eduarda no expediente. Outros envios e ações dependem da sua confirmação.</p>
        <div className="mt-2 rounded-lg bg-white px-2 py-2 text-xs text-slate-700">
          {monitor.isLoading?'Consultando monitoramento…':monitor.isError?'Não foi possível consultar o monitoramento.':automatico?.pendente?(automatico?.em_expediente?'Na fila de análise automática.':'Na fila para o próximo expediente.'):automatico?.analisado_em?'Última análise automática: '+new Date(automatico.analisado_em).toLocaleString('pt-BR',{timeZone:'America/Recife'}):'Aguardando a primeira análise de mensagem recebida.'}
          {analiseManual&&automatico?.analise&&<button type="button" className="ml-2 font-semibold text-emerald-700" onClick={()=>setAnalise(null)}>Ver análise automática</button>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl border border-slate-200 p-3"><div className="text-xs text-slate-500">Tarefas abertas</div><div className="mt-1 text-2xl font-semibold text-slate-900">{abertas.length}</div></div>
        <div className="rounded-xl border border-red-100 bg-red-50 p-3"><div className="text-xs text-red-700">Atrasadas</div><div className="mt-1 text-2xl font-semibold text-red-700">{atrasadas.length}</div></div>
      </div>
      {abertas.length>0 && <section className="space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Próximas ações vinculadas</h3>{abertas.slice(0,8).map(t=><div key={t.id} className="rounded-lg border border-slate-200 p-3"><p className="text-sm font-medium text-slate-800">{t.titulo}</p><p className={'mt-1 text-xs '+(prazo(t)?'text-red-600':'text-slate-500')}>{prazo(t)?'Atrasada · ':''}{t.data_conclusao_prevista || 'Sem prazo'}{t.responsavel_principal_nome?' · '+t.responsavel_principal_nome:''}</p></div>)}</section>}
      <button onClick={()=>analisar()} disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#10353C] px-4 py-3 text-sm font-semibold text-white hover:bg-[#174b54] disabled:opacity-60">{loading?<Loader2 size={17} className="animate-spin"/>:analise?<RefreshCw size={17}/>:<Sparkles size={17}/>} {loading?'Analisando...':analise?'Atualizar análise':'Analisar atendimento'}</button>
      {erro && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</p>}
      {analise && <section className="space-y-3">
        <div className="rounded-xl border border-slate-200 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-slate-900">{analiseManual?"Resumo sob demanda":"Resumo automático"}</h3><span className={'rounded-full px-2 py-1 text-xs font-medium '+(['alta','urgente'].includes(analise.prioridade)?'bg-red-100 text-red-700':'bg-emerald-100 text-emerald-800')}>{prioridade[analise.prioridade]||analise.prioridade}</span></div><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{analise.resumo}</p><p className="mt-2 text-xs text-slate-500">{analise.situacao} · {contagem?.mensagens_analisadas||0} mensagens analisadas</p></div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><h3 className="text-sm font-semibold text-emerald-900">Próxima ação recomendada</h3><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{analise.proxima_acao}</p>{analise.setor_sugerido&&<p className="mt-2 text-xs font-medium text-emerald-800">Setor: {analise.setor_sugerido}</p>}{analise.conclusao_sugerida&&<p className="mt-2 flex items-center gap-1 text-xs font-semibold text-emerald-800"><CheckCircle2 size={14}/> Verificar conclusão com o responsável.</p>}{analise.sugerir_tarefa&&<p className="mt-2 text-xs font-semibold text-emerald-800">Recomenda criar ou revisar uma tarefa.</p>}{analise.sugerir_transferencia&&<p className="mt-2 text-xs font-semibold text-emerald-800">Recomenda encaminhar ao setor indicado.</p>}</div>
        {analise.mensagem&&<div className="rounded-xl border border-slate-200 p-3"><h3 className="text-sm font-semibold">Mensagem sugerida</h3><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{analise.mensagem}</p><button type="button" onClick={()=>onDraft(analise.mensagem)} className="mt-3 flex items-center gap-2 text-sm font-semibold text-emerald-700"><MessageSquare size={15}/> Inserir no campo de mensagem</button><button type="button" disabled={gerandoVoz||enviandoVoz} onClick={()=>gerarVoz(analise.mensagem)} className="mt-3 flex items-center gap-2 text-sm font-semibold text-emerald-700 disabled:opacity-50">{gerandoVoz?<Loader2 size={15} className="animate-spin"/>:<span aria-hidden="true">🔊</span>}{gerandoVoz?'Gerando áudio…':'Gerar resposta em áudio'}</button>{voz&&<div className="mt-3 space-y-2 rounded-lg bg-slate-50 p-2"><p className="text-xs text-slate-600">Voz gerada por IA. Confira antes de enviar.</p><audio controls src={voz.url} className="w-full" /><p className="text-xs text-slate-500">{voz.roteiro}</p><button type="button" onClick={enviarVoz} disabled={enviandoVoz||envioIncerto} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{enviandoVoz?'Enviando…':envioIncerto?'Confira o histórico antes de repetir':'Enviar áudio no WhatsApp'}</button></div>}</div>}
        {analise.observacao&&<div className="rounded-xl border border-slate-200 p-3"><h3 className="text-sm font-semibold">Observação interna sugerida</h3><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{analise.observacao}</p><button type="button" disabled={saving} onClick={salvarNota} className="mt-3 text-sm font-semibold text-emerald-700">{saving?'Salvando...':'Registrar observação'}</button></div>}
      </section>}
      <div className="grid grid-cols-2 gap-2"><button onClick={onNewTask} className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 p-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><ClipboardList size={16}/> Nova tarefa</button><button onClick={onTransfer} className="flex items-center justify-center gap-2 rounded-lg border border-slate-200 p-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Users size={16}/> Transferir</button></div>
    </div>
    <form onSubmit={e=>{e.preventDefault();if(comando.trim()){analisar(comando.trim());setComando('');}}} className="shrink-0 border-t border-slate-200 bg-white p-3">
      <label className="block text-xs font-medium text-slate-700 mb-1">Peça uma orientação ao Rekis</label><div className="flex gap-2"><input value={comando} onChange={e=>setComando(e.target.value)} maxLength={500} placeholder="O que devo fazer agora?" className="min-w-0 flex-1 rounded-lg border border-slate-300 p-2.5 text-sm outline-none focus:border-emerald-500"/><button disabled={loading||!comando.trim()} className="rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white disabled:opacity-40">Enviar</button></div>
    </form>
  </aside>;
}