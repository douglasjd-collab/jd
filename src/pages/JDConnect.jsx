import React, {useState,useEffect,useRef} from 'react';
import {base44} from '@/api/base44Client';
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
 const [busy,setBusy]=useState(false);
 const [connection,setConnection]=useState(null);
 const [checking,setChecking]=useState(false);
 async function checkConnection(){if(checking)return;setChecking(true);setConnection(null);try{const r=await base44.functions.invoke('jdConnectCheckConnection',{});setConnection(r.data);}catch(e){setConnection({message:'Falha ao executar a verificação no Base44.'});}finally{setChecking(false);}}
 const [plans,setPlans]=useState([]);
 const [clients,setClients]=useState([]);
 const [error,setError]=useState('');
 const [users,setUsers]=useState([]);
 const [links,setLinks]=useState([]);
 const [pv,setPv]=useState('093011');
 const [seller,setSeller]=useState('');
 const lock=useRef(false);
 async function load(){
  const [v,l,m,u,p,c]=await Promise.all([base44.entities.JDConnectVenda.filter({teste:true}),base44.entities.JDConnectLog.filter({teste:true}),base44.entities.JDConnectVendedor.list(),base44.entities.User.list(),base44.entities.JDConnectPlano.filter({teste:true}),base44.entities.JDConnectCliente.filter({teste:true})]);
  setPlans(p);setClients(c);
  setSales(v);setLogs(l.map(x=>({date:new Date(x.created_date).toLocaleString('pt-BR'),message:x.mensagem})));setLinks(m);setUsers(u);
 }
 useEffect(()=>{if(user?.role==='admin')load().catch(e=>setError(e.message));},[user?.role]);
 async function action(fn){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await fn();await load();}catch(e){setError(e.message||'Falha na operação');}finally{lock.current=false;setBusy(false);}}
 function saveLink(){return action(async()=>{const existing=await base44.entities.JDConnectVendedor.filter({pv});if(existing.length>1)throw Error('Código duplicado: revisar cadastro');if(existing.length)await base44.entities.JDConnectVendedor.update(existing[0].id,{user_id:seller});else await base44.entities.JDConnectVendedor.create({pv,user_id:seller});});}
 if(user?.role!=='admin') return <p className="p-6">Acesso exclusivo para administradores.</p>;
 function simulate(){return action(async()=>{
  await base44.functions.invoke('jdConnectTestSync',{mode:'test'});
 });}
 return <div className="space-y-5 p-2">
 <header className="rounded-xl bg-primary text-primary-foreground p-5"><h1 className="text-2xl font-bold">JD Connect</h1><p>Consórcio Canopus · Central de integrações</p></header>
 <div className="rounded-lg border p-4 flex gap-3 items-center"><ShieldCheck className="h-5 w-5"/><div><strong>Ambiente de demonstração — desconectado</strong><p className="text-sm">Sem acesso ao AFV, sem gravação de dados reais e sem envio de WhatsApp. Os registros fictícios são armazenados separadamente.</p></div></div>
 <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{[['Vendas de teste',sales.length],['Clientes de teste',clients.length],['Planos de teste',plans.length],['Cotas pendentes',sales.filter(x=>!x.cota).length]].map(([label,n])=><Card key={label}><CardContent className="p-4"><p className="text-sm text-muted-foreground">{label}</p><strong className="text-2xl">{n}</strong></CardContent></Card>)}</div>
 <Card><CardHeader><CardTitle>Conectividade AFV Canopus</CardTitle></CardHeader><CardContent className="space-y-3"><p className="text-sm">Verificação do endereço oficial, sem login, credenciais ou importação. Execute apenas se autorizado.</p><Button disabled={checking} onClick={checkConnection}>{checking?'Verificando...':'Testar comunicação com AFV'}</Button>{connection&&<div role="status" className="border rounded p-3"><p>{connection.message}</p>{connection.status!=null&&<p>HTTP {connection.status} · {connection.ms} ms</p>}</div>}</CardContent></Card>
 <Card><CardHeader><CardTitle>Configuração aprovada</CardTitle></CardHeader><CardContent className="space-y-3"><p>Automóveis · Imóveis · Motocicletas</p><p>Vendas, clientes, planos, grupos, taxas, parcelas e regras comerciais.</p><div className="flex gap-3 flex-wrap">{['08:00','12:00','17:00'].map(h=><span key={h} className="border rounded-lg px-5 py-2 font-semibold">{h}</span>)}</div><p className="text-sm text-muted-foreground">Horário de Brasília · Agendamento ainda não ativado · Canal previsto: J D Promotora</p><Button disabled={busy} onClick={simulate}><RefreshCw className="mr-2 h-4 w-4"/>Executar sincronização de teste</Button></CardContent></Card>
 <Card><CardHeader><CardTitle>Vendas fictícias e pendências</CardTitle></CardHeader><CardContent>{sales.length===0?<p>Nenhum teste executado.</p>:sales.map(s=><div key={s.contrato} className="space-y-2"><p className="font-medium">{s.contrato} · {s.cliente}</p><p>{s.produto} · {s.credito.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</p><p>{s.cota?'Cota: '+s.cota:'Pendente de informar cota'}</p><div className="flex flex-wrap gap-2"><input aria-label="Cota de teste" className="border rounded-md p-2 bg-background" value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Número da cota"/><Button disabled={!/^\d+$/.test(draft)} onClick={()=>action(async()=>{await base44.entities.JDConnectVenda.update(s.id,{cota:draft});setDraft('');})}>Salvar cota de teste</Button></div></div>)}</CardContent></Card>
 <Card><CardHeader><CardTitle>Planos de homologação — não comercializar</CardTitle></CardHeader><CardContent>{plans.length?plans.map(p=><div key={p.id} className="border-b py-3"><strong>{p.produto}</strong><p className="text-sm">{p.prazo} meses · Grupo {p.grupo} · {p.modalidade} · {p.reajuste}</p><p className="text-sm">Crédito: {p.credito.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} · Parcela: {p.primeira_parcela.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</p></div>):<p>Nenhum plano de teste.</p>}</CardContent></Card>
 {error&&<p role="alert" className="text-red-600">{error}</p>}
 <Card><CardHeader><CardTitle>Vinculação de vendedores Canopus</CardTitle></CardHeader><CardContent className="space-y-3"><div className="flex flex-wrap gap-2"><select aria-label="Código PV" value={pv} onChange={e=>{setPv(e.target.value);setSeller('')}} className="border rounded p-2 bg-background">{['093011','054375'].map(x=><option key={x}>{x}</option>)}</select><select aria-label="Usuário CRM" value={seller} onChange={e=>setSeller(e.target.value)} className="border rounded p-2 bg-background"><option value="">Selecione o usuário</option>{users.map(u=><option key={u.id} value={u.id}>{u.full_name||u.email}</option>)}</select><Button disabled={busy||!seller} onClick={saveLink}>Salvar vínculo</Button></div>{links.map(l=><p key={l.id}>{l.pv} — {users.find(u=>u.id===l.user_id)?.full_name||'Usuário vinculado'}</p>)}</CardContent></Card>
 <Card><CardHeader><CardTitle>Histórico permanente de testes</CardTitle></CardHeader><CardContent>{logs.length?logs.map((l,i)=><p className="border-b py-2 text-sm" key={i}>{l.date} — {l.message}</p>):<p>Nenhuma execução.</p>}</CardContent></Card>
 </div>;
}
