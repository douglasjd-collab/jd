import React, { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { toast } from 'sonner';
import { Loader2, RefreshCw, Shuffle, Users, Inbox } from 'lucide-react';

const inputClass = 'w-full rounded-lg border border-slate-200 bg-white p-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700';

export default function DistribuicaoLeadsHeitor({ empresaId }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(null);

  const call = async (args) => (await base44.functions.invoke('distribuirLeads', { empresa_id: empresaId || undefined, ...args })).data;

  const load = async () => {
    if (!empresaId) return;
    setLoading(true);
    try {
      const res = await call({ acao: 'obter' });
      setData(res);
      const todos = (res.vendedores || []).filter((v) => v.recebe);
      const config = res.config || {};
      setForm({
        ativo: config.ativo === true,
        criterio: config.criterio || 'balanceado',
        limite_leads: config.limite_leads || 0,
        connection_ids: config.connection_ids || [],
        colaborador_ids: config.colaborador_ids?.length ? config.colaborador_ids : todos.map((v) => v.id),
        todos_selecionados: !config.colaborador_ids?.length,
      });
    } catch (e) {
      setData(null);
      toast.error(e?.response?.data?.error || 'Não foi possível carregar a distribuição de leads.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [empresaId]);

  const patch = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const alternarConexao = (id) => patch('connection_ids', form.connection_ids.includes(id) ? form.connection_ids.filter((c) => c !== id) : [...form.connection_ids, id]);
  const alternarVendedor = (id) => patch('colaborador_ids', form.colaborador_ids.includes(id) ? form.colaborador_ids.filter((c) => c !== id) : [...form.colaborador_ids, id]);

  const salvar = async () => {
    const elegiveis = (data?.vendedores || []).filter((v) => v.recebe).map((v) => v.id);
    const selecionados = form.colaborador_ids;
    if (!selecionados.length) return toast.error('Selecione ao menos um vendedor para receber os leads.');
    setBusy(true);
    try {
      await call({
        acao: 'salvar',
        ativo: form.ativo,
        criterio: form.criterio,
        limite_leads: Number(form.limite_leads) || 0,
        connection_ids: form.connection_ids,
        // Todos os vendedores elegíveis selecionados = sem restrição nominal.
        colaborador_ids: elegiveis.every((id) => selecionados.includes(id)) ? [] : selecionados,
      });
      toast.success('Distribuição de leads atualizada.');
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Não foi possível salvar a distribuição.');
    } finally {
      setBusy(false);
    }
  };

  const distribuirAgora = async () => {
    setBusy(true);
    try {
      const res = await call({ acao: 'distribuir_pendentes' });
      if (res.distribuidas) toast.success(`${res.distribuidas} conversa(s) distribuída(s) entre os vendedores.`);
      else toast.info(res.motivo === 'desativado' ? 'Ative a distribuição antes de executar.' : 'Nenhum vendedor disponível para receber as conversas sem responsável.');
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Não foi possível distribuir agora.');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <section className="flex justify-center rounded-xl border bg-white p-8 dark:bg-slate-900"><Loader2 className="animate-spin text-slate-400" /></section>;
  if (!data) return null;

  const vendedores = data.vendedores || [];
  const elegiveis = vendedores.filter((v) => v.recebe);

  return (
    <section className="space-y-4 rounded-xl border bg-white p-6 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><Shuffle className="h-4 w-4 text-emerald-600" />Heitor • Distribuição automática de leads</h2>
          <p className="text-sm text-slate-500">Cada novo contato que chega no WhatsApp é encaminhado a um vendedor disponível. Sem vendedor livre, vale o responsável padrão da conexão.</p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm font-medium">{form?.ativo ? 'Ativa' : 'Desativada'}</span>
          <Switch checked={form?.ativo === true} disabled={busy || !data.agente} onCheckedChange={(v) => patch('ativo', v)} aria-label="Ativar distribuição automática de leads" />
        </div>
      </div>

      {!data.agente ? (
        <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">Cadastre o agente Heitor (função Follow-up) nesta empresa, na aba Agentes, para ativar a distribuição.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border p-3"><p className="flex items-center gap-2 text-xs text-slate-500"><Users className="h-3.5 w-3.5" />Vendedores aptos</p><p className="mt-1 text-xl font-semibold">{elegiveis.length}</p></div>
            <div className="rounded-lg border p-3"><p className="flex items-center gap-2 text-xs text-slate-500"><Inbox className="h-3.5 w-3.5" />Conversas sem responsável</p><p className="mt-1 text-xl font-semibold">{data.sem_responsavel}</p></div>
            <div className="rounded-lg border p-3"><p className="text-xs text-slate-500">Última alteração</p><p className="mt-1 text-sm font-medium">{data.config?.atualizado_em ? new Date(data.config.atualizado_em).toLocaleString('pt-BR') : '—'}{data.config?.atualizado_por_nome ? ` • ${data.config.atualizado_por_nome}` : ''}</p></div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5 text-sm font-medium">Critério
              <select className={inputClass} value={form.criterio} disabled={busy} onChange={(e) => patch('criterio', e.target.value)}>
                <option value="balanceado">Balanceado (quem tem menos leads)</option>
                <option value="rodizio">Rodízio (quem recebeu há mais tempo)</option>
              </select>
            </label>
            <label className="block space-y-1.5 text-sm font-medium">Limite de leads simultâneos por vendedor
              <input type="number" min={0} max={999} className={inputClass} value={form.limite_leads} disabled={busy} onChange={(e) => patch('limite_leads', e.target.value)} />
              <span className="text-xs font-normal text-slate-500">0 = sem limite. Ao atingir o limite, o vendedor para de receber novos leads.</span>
            </label>
          </div>

          <fieldset className="rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Conexões que distribuem</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {(data.conexoes || []).map((c) => (
                <label key={c.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={form.connection_ids.includes(c.id)} disabled={busy} onChange={() => alternarConexao(c.id)} />
                  <span>{c.nome}{c.telefone ? ` • +${c.telefone}` : ''}</span>
                  <span className="text-xs text-slate-500">{c.status}</span>
                </label>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-500">Sem seleção, todas as conexões da empresa distribuem.</p>
          </fieldset>

          <fieldset className="rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">Vendedores que recebem leads</legend>
            {!vendedores.length ? <p className="text-sm text-slate-500">Nenhum colaborador com perfil de venda ativo nesta empresa.</p> : (
              <div className="grid gap-2 sm:grid-cols-2">
                {vendedores.map((v) => (
                  <label key={v.id} className={'flex items-center gap-2 text-sm ' + (v.recebe ? '' : 'text-slate-400')}>
                    <input type="checkbox" checked={form.colaborador_ids.includes(v.id)} disabled={busy || !v.recebe} onChange={() => alternarVendedor(v.id)} />
                    <span className="flex-1 truncate">{v.nome}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{v.carga} lead(s)</span>
                    {!v.user_id && <span className="text-xs">sem login</span>}
                    {v.user_id && !v.conexoes_acesso && <span className="text-xs">sem acesso</span>}
                  </label>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs text-slate-500">Somente colaboradores ativos, com login e com acesso à conexão podem receber. O acesso é definido em Usuários • Canais do WhatsApp.</p>
          </fieldset>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">A distribuição acontece na chegada do primeiro contato; conversas já abertas continuam com o responsável atual.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={busy} onClick={distribuirAgora}><Inbox className="mr-2 h-4 w-4" />Distribuir sem responsável agora</Button>
              <Button disabled={busy} onClick={salvar}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}Salvar distribuição</Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}