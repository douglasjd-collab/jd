import React, {useState} from 'react';
import {useAuth} from '@/lib/AuthContext';
import {Card, CardContent, CardHeader, CardTitle} from '@/components/ui/card';
import {Button} from '@/components/ui/button';
import {RefreshCw, ShieldCheck} from 'lucide-react';
const sample = [{contrato:'TESTE-001',cliente:'Cliente fictício',produto:'Automóveis',credito:80000,cota:''}];
export default function JDConnect(){
 const {user}=useAuth();
 const [sales,setSales]=useState([]);
 const [logs,setLogs]=useState([]);
 const [draft,setDraft]=useState('');
 if(user?.role!=='admin') return <p className="p-6">Acesso exclusivo para administradores.</p>;
 function simulate(){
  setSales(old=>old.length?old:sample.map(x=>({...x})));
  setLogs(old=>[{date:new Date().toLocaleString('pt-BR',{timeZone:'America/Recife'}),message:sales.length?'Teste repetido: nenhum contrato duplicado':'Teste: 1 contrato fictício e 1 cliente fictício'},...old]);
 }
 return <div className="space-y-5 p-2">
 <header className="rounded-xl bg-primary text-primary-foreground p-5"><h1 className="text-2xl font-bold">JD Connect</h1><p>Consórcio Canopus · Central de integrações</p></header>
 <div className="rounded-lg border p-4 flex gap-3 items-center"><ShieldCheck className="h-5 w-5"/><div><strong>Ambiente de demonstração — desconectado</strong><p className="text-sm">Sem acesso ao AFV, sem gravação de dados reais e sem envio de WhatsApp. Os testes são temporários.</p></div></div>
 <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[['Vendas de teste',sales.length],['Clientes de teste',sales.length],['Planos reais','—'],['Cotas pendentes',sales.filter(x=>!x.cota).length]].map(([label,n])=><Card key={label}><CardContent className="p-4"><p className="text-sm text-muted-foreground">{label}</p><strong className="text-2xl">{n}</strong></CardContent></Card>)}</div>
 <Card><CardHeader><CardTitle>Configuração aprovada</CardTitle></CardHeader><CardContent className="space-y-3"><p>Automóveis · Imóveis · Motocicletas</p><p>Vendas, clientes, planos, grupos, taxas, parcelas e regras comerciais.</p><div className="flex gap-3 flex-wrap">{['08:00','12:00','17:00'].map(h=><span key={h} className="border rounded-lg px-5 py-2 font-semibold">{h}</span>)}</div><p className="text-sm text-muted-foreground">Horário de Brasília · Agendamento ainda não ativado · Canal previsto: J D Promotora</p><Button onClick={simulate}><RefreshCw className="mr-2 h-4 w-4"/>Executar teste local</Button></CardContent></Card>
 <Card><CardHeader><CardTitle>Vendas fictícias e pendências</CardTitle></CardHeader><CardContent>{sales.length===0?<p>Nenhum teste executado.</p>:sales.map(s=><div key={s.contrato} className="space-y-2"><p className="font-medium">{s.contrato} · {s.cliente}</p><p>{s.produto} · {s.credito.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</p><p>{s.cota?'Cota: '+s.cota:'Pendente de informar cota'}</p><div className="flex flex-wrap gap-2"><input aria-label="Cota de teste" className="border rounded-md p-2 bg-background" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Número da cota"/><Button disabled={!/^\d+$/.test(draft)} onClick={()=>{setSales(old=>old.map(x=>x.contrato===s.contrato?{...x,cota:draft}:x));setDraft('')}}>Salvar cota de teste</Button></div></div>)}</CardContent></Card>
 <Card><CardHeader><CardTitle>Histórico desta sessão de teste</CardTitle></CardHeader><CardContent>{logs.length?logs.map((l,i)=><p className="border-b py-2 text-sm" key={i}>{l.date} — {l.message}</p>):<p>Nenhuma execução.</p>}</CardContent></Card>
 </div>;
}
