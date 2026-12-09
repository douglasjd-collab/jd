import React, { useState } from 'react';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ShieldCheck, FileCheck, Download } from 'lucide-react';
import { jdConnectSettings, jdConnectExample, validateJDConnect } from './jdConnectValidation';

export default function JDConnectPanel() {
  const [result,setResult] = useState(null);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const validate = async e => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    setBusy(true); setResult(null); setError('');
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Limite de 5 MB por lote.');
      let data;
      try { data = JSON.parse(await file.text()); } catch { throw new Error('Arquivo JSON inválido.'); }
      setResult(validateJDConnect(data));
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(jdConnectExample,null,2)],{type:'application/json'}));
    const a = document.createElement('a'); a.href=url; a.download='jd-connect-modelo-ficticio.json'; a.click(); URL.revokeObjectURL(url);
  };
  return <Card className="border-emerald-200 shadow-sm">
    <CardHeader><CardTitle className="flex items-center gap-2"><ShieldCheck className="w-5 h-5 text-emerald-600"/> JD Connect · Canopus</CardTitle><CardDescription>Etapa 1 — validação local de arquivos. Agente ainda não conectado; nenhum envio ou agendamento ativo.</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-sm">{[['Vendas',jdConnectSettings.sales],['Planos ativos',jdConnectSettings.plans],['Clientes',jdConnectSettings.clients],['WhatsApp JD',jdConnectSettings.notifications]].map(([label,on])=><div key={label} className="rounded-lg border p-3"><p className="font-medium">{label}</p><p className="text-emerald-700">{on?'Planejado':'Desativado'}</p></div>)}</div>
      <p className="text-sm"><strong>Intervalo previsto:</strong> {jdConnectSettings.intervalMinutes} minutos. Aguardando autorização e teste do AFV.</p>
      <div className="rounded-lg border p-4 space-y-3"><p className="font-medium flex gap-2 items-center"><FileCheck className="w-4 h-4"/> Validar lote de teste</p><p className="text-sm text-muted-foreground">Use apenas dados autorizados no formato JSON do modelo. A validação ocorre no navegador, sem enviar os dados, gravar registros ou desativar planos.</p><Button variant="outline" onClick={download}><Download className="w-4 h-4 mr-2"/> Baixar modelo fictício</Button><label className="block text-sm font-medium">Arquivo JSON<input className="block mt-2 w-full text-sm" type="file" accept=".json,application/json" onChange={validate} disabled={busy}/></label>
      {busy && <p role="status">Validando...</p>}{error && <p role="alert" className="text-red-700 text-sm">{error}</p>}
      {result && <div role="status" className="space-y-2"><p className={result.valid?'text-emerald-700 font-semibold':'text-red-700 font-semibold'}>{result.valid?'Estrutura válida — nenhuma gravação realizada.':'Lote rejeitado para revisão.'}</p>{[['plans','Planos'],['sales','Vendas'],['clients','Clientes']].map(([key,label])=><p key={key} className="text-sm">{label}: {result.counts[key].valid} de {result.counts[key].total} registros estruturalmente válidos</p>)}{result.errors.length>0&&<ul className="text-sm text-red-700 list-disc pl-5">{result.errors.slice(0,20).map((msg,i)=><li key={i}>{msg}</li>)}</ul>}{result.errors.length>20&&<p className="text-sm">Exibindo os primeiros 20 de {result.errors.length} avisos.</p>}</div>}
      </div><p className="text-xs text-muted-foreground">Modelo interno provisório: o mapeamento real depende dos relatórios e telas do AFV. Nenhuma senha, token ou sessão da Canopus é solicitada por este módulo.</p>
    </CardContent>
  </Card>;
}
