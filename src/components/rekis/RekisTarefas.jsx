import React, {useMemo} from 'react';
import {Dialog,DialogContent,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {ClipboardList,Copy,AlertTriangle,Clock,CheckCircle2} from 'lucide-react';
import {toast} from 'sonner';
import RekisAvatar from './RekisAvatar';

export default function RekisTarefas({open,onClose,tarefas=[],onOpenTask,onNewTask}) {
  const hoje = new Intl.DateTimeFormat('en-CA',{timeZone:'America/Recife',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const dados = useMemo(()=>{
    const abertas = tarefas.filter(t=>!['concluido','arquivado','cancelado','finalizado'].includes(t.status));
    const atrasadas = abertas.filter(t=>t.vencimento_em ? new Date(t.vencimento_em).getTime()<Date.now() : t.data_conclusao_prevista && t.data_conclusao_prevista<hoje);
    const criticas = abertas.filter(t=>['alta','urgente'].includes(t.prioridade)||t.prioridade_destaque);
    const realizadas = tarefas.filter(t=>t.status==='concluido' && String(t.data_conclusao_real||'').slice(0,10)===hoje);
    const fila = [...new Map([...criticas,...atrasadas,...abertas.filter(t=>t.data_conclusao_prevista===hoje),...abertas.filter(t=>t.status==='a_fazer')].map(t=>[t.id,t])).values()];
    return {abertas,atrasadas,criticas,realizadas,fila};
  },[tarefas,hoje]);
  const instruir=t=>t.pendencia_com==='cliente'?'Confirmar retorno do cliente.':t.pendencia_com?'Cobrar retorno de '+t.pendencia_com.replaceAll('_',' ')+'.':'Revisar a pendência com o responsável.';
  const relatorio = ['REKIS — RESUMO OPERACIONAL '+hoje,'Concluídas hoje: '+dados.realizadas.length,'Abertas: '+dados.abertas.length,'Atrasadas: '+dados.atrasadas.length,'Prioritárias: '+dados.criticas.length,'','PRÓXIMAS AÇÕES',...dados.fila.map(t=>'• '+t.titulo+' — '+(t.responsavel_principal_nome||'Sem responsável')+' — '+instruir(t))].join('\n');
  return <Dialog open={open} onOpenChange={o=>{if(!o)onClose();}}><DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
    <DialogHeader><DialogTitle className="flex items-center gap-3"><RekisAvatar className="h-14 w-14"/><div>Rekis IA <div className="text-xs font-normal text-slate-500">Acompanhamento de tarefas</div></div></DialogTitle></DialogHeader>
    <p className="text-sm text-slate-600">Resumo das tarefas disponíveis para o seu perfil. Expediente: 08h–17h.</p>
    <div className="grid grid-cols-2 gap-2">
      {[[CheckCircle2,'Concluídas hoje',dados.realizadas.length,'text-emerald-700'],[ClipboardList,'Pendentes',dados.abertas.length,'text-slate-800'],[Clock,'Atrasadas',dados.atrasadas.length,'text-red-600'],[AlertTriangle,'Prioritárias',dados.criticas.length,'text-orange-700']].map(([Icon,label,total,color])=><div key={label} className="rounded-xl border p-3"><p className="flex items-center gap-1.5 text-xs text-slate-500"><Icon size={14}/>{label}</p><p className={'mt-2 text-2xl font-bold '+color}>{total}</p></div>)}
    </div>
    <h3 className="text-sm font-semibold">Próximas ações recomendadas</h3>
    {dados.fila.length===0?<p className="text-sm text-slate-500">Nenhuma pendência prioritária ou a fazer nas tarefas carregadas.</p>:<div className="max-h-64 space-y-2 overflow-y-auto">{dados.fila.map(t=><button key={t.id} onClick={()=>{onClose();onOpenTask(t);}} className="w-full rounded-lg border border-slate-200 p-3 text-left hover:bg-emerald-50"><p className="text-sm font-semibold">{t.titulo}</p><p className="mt-1 text-xs text-slate-500">{t.responsavel_principal_nome||'Sem responsável'} · {t.data_conclusao_prevista||'Sem prazo'}</p><p className="mt-1 text-xs text-emerald-800">{instruir(t)}</p></button>)}</div>}
    <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={async()=>{try{await navigator.clipboard.writeText(relatorio);toast.success('Resumo copiado');}catch{toast.error('Não foi possível copiar');}}}><Copy size={15} className="mr-2"/> Copiar resumo</Button><Button className="bg-emerald-700 hover:bg-emerald-800" onClick={()=>{onClose();onNewTask();}}>Nova tarefa</Button></div>
    <p className="text-xs text-slate-500">Avisos automáticos pela J D Promotora: novas tarefas no expediente, lembretes às 08h, 10h, 13h e 16h, e fechamento às 17h em dias úteis. O resumo acima também pode ser consultado a qualquer momento.</p>
  </DialogContent></Dialog>;
}