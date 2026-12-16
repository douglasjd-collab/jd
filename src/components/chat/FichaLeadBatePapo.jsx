import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { podeReusarFicha } from './useAtualizacaoFichaLead';

const statusFicha = (erro) => Number(erro?.response?.status ?? erro?.status ?? 0);
const erroFicha = (erro) => statusFicha(erro) === 429
  ? 'O CRM atingiu o limite temporário de consultas. Aguarde alguns segundos.'
  : erro?.response?.data?.error || erro.message || 'Não foi possível carregar a ficha.';
const podeRepetir = (tentativa, erro) => {
  const status = statusFicha(erro);
  return tentativa < 1 && (status === 429 || status === 0 || status >= 500);
};
const aguardarRepeticao = (_, erro) =>
  statusFicha(erro) === 429 ? Math.max(10, Number(erro?.response?.headers?.['retry-after']) || 0) * 1000 : 2500;

async function consultarLead(conversaId, clienteId, acao) {
  const { data } = await base44.functions.invoke('informacoesLeadBatePapo', {
    conversa_id: conversaId, cliente_id: clienteId || undefined, acao,
  });
  if (!data || data.error) throw new Error(data?.error || 'Ficha indisponível.');
  return data;
}

function formatarNascimento(valor) {
  return /^\d{4}-\d{2}-\d{2}/.test(valor || '')
    ? valor.slice(0, 10).split('-').reverse().join('/')
    : valor;
}

function ListaProdutos({ titulo, itens, vazio }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold text-slate-800">{titulo}</h3>
      {itens.length === 0 && <p className="text-[11px] text-slate-500">{vazio}</p>}
      {itens.map((item) => (
        <article key={item.id} className="space-y-1 rounded-md border border-slate-200 bg-slate-50/60 p-2">
          <p className="text-xs font-semibold capitalize text-slate-900">{item.produto}</p>
          {item.instituicao && <p className="text-xs font-medium text-emerald-800">{item.instituicao}</p>}
          {item.descricao && <p className="text-[11px] capitalize text-slate-600">{item.descricao}</p>}
          {item.status && <p className="text-[11px] capitalize text-slate-600">{item.status}</p>}
          {(item.grupo || item.cota) && (
            <p className="text-[11px] text-slate-600">
              {[item.grupo && 'Grupo ' + item.grupo, item.cota && 'Cota ' + item.cota].filter(Boolean).join(' · ')}
            </p>
          )}
          {item.contrato && <p className="break-words text-[11px] text-slate-600">Nº {item.contrato}</p>}
          {item.caminho && (
            <a href={item.caminho} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[11px] text-emerald-800 hover:underline">
              Abrir registro <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </article>
      ))}
    </section>
  );
}

export default function FichaLeadBatePapo({ conversaId, connectionId, empresaId, user }) {
  const queryClient = useQueryClient();
  const cachePermitido = podeReusarFicha(user, empresaId, connectionId);
  const tempoMemoria = cachePermitido ? 10 * 60 * 1000 : 0;
  const tempoAtual = cachePermitido ? 2 * 60 * 1000 : 0;
  const [clienteId, setClienteId] = useState('');
  const [cpf, setCpf] = useState('');
  const [revelando, setRevelando] = useState(false);
  const { data, isPending, isError, isFetching, error, refetch } = useQuery({
    queryKey: ['ficha-lead-bate-papo', user?.id, empresaId, conversaId, clienteId],
    enabled: !!conversaId && !!user?.id && !!empresaId,
    gcTime: tempoMemoria,
    staleTime: query => query.state.data?.cliente ? tempoAtual : 0,
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: false,
    retry: podeRepetir,
    retryDelay: aguardarRepeticao,
    queryFn: () => consultarLead(conversaId, clienteId, 'resumo_cadastro'),
  });
  const clienteResolvido = !isError && data?.cliente?.id;
  const chaveProdutos = ['produtos-lead-bate-papo', user?.id, empresaId, conversaId, clienteResolvido];
  const consultaProdutos = useQuery({
    queryKey: chaveProdutos,
    enabled: !!clienteResolvido,
    gcTime: tempoMemoria,
    staleTime: query => query.state.data?.consulta_parcial ? 0 : tempoAtual,
    refetchOnReconnect: 'always',
    refetchOnWindowFocus: false,
    retry: podeRepetir,
    retryDelay: aguardarRepeticao,
    queryFn: () => consultarLead(conversaId, clienteResolvido,
      queryClient.getQueryState(chaveProdutos)?.isInvalidated ? 'atualizar_produtos' : 'produtos'),
  });

  if (isPending) return <p role="status" className="text-xs text-slate-500">Carregando ficha do cliente…</p>;
  if (isError) return (
    <div className="space-y-2" role="status">
      <p className="text-xs text-slate-600">{erroFicha(error)}</p>
      <Button type="button" size="sm" variant="outline" disabled={isFetching} onClick={() => refetch()}>Tentar novamente</Button>
    </div>
  );
  if (!data.cliente) {
    if (!data.candidatos?.length) return <p className="text-xs text-slate-500">Nenhuma ficha de cliente vinculada ou encontrada por telefone.</p>;
    return (
      <div className="space-y-2">
        <p className="text-xs font-medium text-slate-800">Mais de um cadastro usa este telefone</p>
        <p className="text-[11px] text-slate-500">Selecione o cliente para abrir a ficha.</p>
        {data.candidatos.map((c) => (
          <Button key={c.id} type="button" size="sm" variant="outline" className="h-auto w-full justify-start whitespace-normal text-left"
            onClick={() => { setCpf(''); setClienteId(c.id); }}
          >
            {c.nome}
          </Button>
        ))}
      </div>
    );
  }

  const cliente = data.cliente;
  const revelarCpf = async () => {
    if (cpf) { setCpf(''); return; }
    setRevelando(true);
    try {
      const { data: resposta } = await base44.functions.invoke('informacoesLeadBatePapo', {
        conversa_id: conversaId, cliente_id: cliente.id, acao: 'revelar_cpf',
      });
      if (!resposta?.cpf) throw new Error(resposta?.error || 'CPF indisponível.');
      setCpf(resposta.cpf);
    } catch (e) {
      toast.error(erroFicha(e));
    } finally {
      setRevelando(false);
    }
  };
  const copiarCpf = async () => {
    try {
      await navigator.clipboard.writeText(cpf);
      toast.success('CPF copiado');
    } catch (_) {
      toast.error('Não foi possível copiar o CPF.');
    }
  };

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-800">Dados do cliente</h3>
          <a href={'/ClienteDetalhes?id=' + encodeURIComponent(cliente.id)} target="_blank" rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-[11px] text-emerald-800 hover:underline">
            Abrir ficha <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
        <p className="break-words text-sm font-medium text-slate-900">{cliente.nome}</p>
        <dl className="space-y-1 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <dt>CPF</dt>
            <dd className="font-medium text-slate-800">
              {cpf ? cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : cliente.cpf_mascarado || 'Não cadastrado'}
            </dd>
            {cliente.pode_revelar_cpf && (
              <Button type="button" variant="ghost" size="sm" className="h-5 px-1 text-[11px]" onClick={revelarCpf} disabled={revelando}>
                {cpf ? 'Ocultar' : 'Revelar'}
              </Button>
            )}
            {cpf && <Button type="button" variant="ghost" size="sm" className="h-5 px-1 text-[11px]" onClick={copiarCpf}>Copiar</Button>}
          </div>
          <div className="flex flex-wrap gap-x-2">
            <dt>Nascimento</dt>
            <dd className="font-medium text-slate-800">{formatarNascimento(cliente.data_nascimento) || 'Não disponível'}</dd>
          </div>
        </dl>
        {clienteId && (
          <Button type="button" size="sm" variant="ghost" className="h-6 px-1 text-[11px]"
            onClick={() => { setCpf(''); setClienteId(''); }}
          >
            Trocar cadastro
          </Button>
        )}
      </section>
      {consultaProdutos.isPending ? (
        <p role="status" className="text-xs text-slate-500">Consultando produtos e propostas…</p>
      ) : consultaProdutos.isError ? (
        <div role="status" className="space-y-1 text-xs text-slate-600">
          <p>{erroFicha(consultaProdutos.error)}</p>
          <Button type="button" size="sm" variant="outline" disabled={consultaProdutos.isFetching}
            onClick={() => consultaProdutos.refetch()}>Atualizar produtos</Button>
        </div>
      ) : (
        <>
          {consultaProdutos.data?.consulta_parcial && (
            <div role="status" className="rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-900">
              {consultaProdutos.data.limite_atingido
                ? 'O CRM limitou a consulta. Aguarde alguns segundos para atualizar os produtos.'
                : 'Parte dos produtos ou propostas está temporariamente indisponível.'}
              <Button type="button" size="sm" variant="ghost" className="h-6 px-1 text-[11px]"
                disabled={consultaProdutos.isFetching} onClick={() => consultaProdutos.refetch()}>
                Atualizar
              </Button>
            </div>
          )}
          <ListaProdutos titulo="Produtos cadastrados" itens={consultaProdutos.data?.produtos || []}
            vazio={consultaProdutos.data?.consulta_parcial ? 'Consulta incompleta.' : 'Nenhum produto vinculado a este cliente.'} />
          <ListaProdutos titulo="Propostas em andamento" itens={consultaProdutos.data?.andamento || []}
            vazio={consultaProdutos.data?.consulta_parcial ? 'Consulta incompleta.' : 'Nenhuma proposta em andamento.'} />
        </>
      )}
    </div>
  );
}

