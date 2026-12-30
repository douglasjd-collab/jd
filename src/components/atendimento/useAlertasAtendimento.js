import { useCallback, useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';

const INTERVALO_MS = 60 * 1000;
function filtrarResolvidas(dados, cortes) {
  if (!dados) return dados;
  const prox = {...dados};
  for (const tipo of ['aguardando','recentes','adiados']) {
    const lista = dados[tipo] || [];
    prox[tipo] = lista.filter(x => {
      const limite = cortes.get(x.conversa_id);
      const inicio = Date.parse(x.aguardando_desde || '');
      return !limite || !Number.isFinite(inicio) || inicio > limite;
    });
    const removidos = lista.length - prox[tipo].length;
    if (removidos) {
      prox['total_'+tipo] = Math.max(0,(dados['total_'+tipo] || 0)-removidos);
      if (tipo !== 'recentes') prox.total = Math.max(0,(prox.total || 0)-removidos);
    }
  }
  return prox;
}

/**
 * Busca as pendências de atendimento (espera > 5 min e revisão de 1 hora).
 * O relógio é do servidor: recarregar a página não reinicia a contagem.
 */
export default function useAlertasAtendimento({ empresaId, ativo }) {
  const [dados, setDados] = useState(null);
  const [atualizando, setAtualizando] = useState(false);
  const prioridades = useRef(new Set());
  const resolvidas = useRef(new Map());
  const emAndamento = useRef(false);
  const [nomesAtuais, setNomesAtuais] = useState({});

  useEffect(() => {
    setNomesAtuais({});
    if (!ativo || !empresaId) return;
    const atualizarNomes = (evento) => {
      if (evento.detail?.empresaId === empresaId) setNomesAtuais(evento.detail.nomes || {});
    };
    window.addEventListener('atendimento:nomes-atualizados', atualizarNomes);
    return () => window.removeEventListener('atendimento:nomes-atualizados', atualizarNomes);
  }, [ativo, empresaId]);

  const buscar = useCallback(async () => {
    if (!empresaId || emAndamento.current) return;
    emAndamento.current = true;
    const revalidar = [...prioridades.current];
    prioridades.current.clear();
    try {
      const { data } = await base44.functions.invoke('alertasAtendimento', { empresa_id: empresaId, revalidar });
      if (data && !data.error) setDados(filtrarResolvidas(data,resolvidas.current));
    } catch (erro) {
      console.error('Falha ao carregar alertas de atendimento:', erro?.message);
    } finally {
      emAndamento.current = false;
      setAtualizando(false);
    }
  }, [empresaId]);

  useEffect(() => {
    if (!ativo || !empresaId) return;
    resolvidas.current.clear();
    setAtualizando(true);
    buscar();

    let timer;
    const agendar = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (emAndamento.current) agendar();
        else buscar();
      }, 350);
    };
    const mudou = (id) => {
      if (id) { prioridades.current.add(id); agendar(); }
    };
    const unsubscribe = base44.entities.MensagemWhatsapp.subscribe(event => {
      const m = event.data;
      if (m?.empresa_id !== empresaId || !m.conversa_id) return;
      if (event.type === 'create' || (event.type === 'update' && m.status === 'enviada')) mudou(m.conversa_id);
    });
    const aoEnviar = e => { if (e.detail?.empresaId === empresaId) mudou(e.detail.conversaId); };
    window.addEventListener('atendimento:resposta-confirmada', aoEnviar);
    const aoResolver = e => {
      if (e.detail?.empresaId !== empresaId) return;
      const id = e.detail.conversaId;
      if (e.detail.pendente === false && e.detail.resolucao_ligacao_ate) {
        const corte = Date.parse(e.detail.resolucao_ligacao_ate);
        if (Number.isFinite(corte)) resolvidas.current.set(id,Math.max(corte,resolvidas.current.get(id)||0));
        setDados(prev=>filtrarResolvidas(prev,resolvidas.current));
      }
      mudou(id);
    };
    window.addEventListener('atendimento:ligacao-resolvida',aoResolver);
    const unsubConversa = base44.entities.ConversaWhatsapp.subscribe(event => {
      if (event.data?.empresa_id === empresaId && event.data?.resolucao_ligacao_ate) mudou(event.data.id || event.id);
    });
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === 'visible') buscar();
    }, INTERVALO_MS);
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') buscar();
    };
    document.addEventListener('visibilitychange', aoVoltar);

    return () => {
      unsubscribe(); unsubConversa();
      window.removeEventListener('atendimento:ligacao-resolvida',aoResolver);
      clearTimeout(timer);
      prioridades.current.clear();
      window.removeEventListener('atendimento:resposta-confirmada', aoEnviar);
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', aoVoltar);
    };
  }, [ativo, empresaId, buscar]);

  // Sobrepor só a apresentação: nome novo não reinicia relógios nem adiamentos.
  const dadosAtuais = dados ? {
    ...dados,
    ...Object.fromEntries(['aguardando', 'recentes', 'revisao', 'adiados'].map(tipo => [
      tipo,
      (dados[tipo] || []).map(item => ({
        ...item,
        cliente_nome: nomesAtuais[item.conversa_id] || item.cliente_nome,
      })),
    ])),
  } : null;

  return { dados: dadosAtuais, atualizando, buscar };
}