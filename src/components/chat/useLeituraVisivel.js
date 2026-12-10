// Marca leitura no CRM com base no que está REALMENTE visível na tela.
//
// Antes a leitura dependia de `window.innerWidth >= 1024` + foco da janela, o
// que falhava em viewport compacto / iframe (painel visível, mas a condição
// dava falso) e deixava o badge verde preso.
//
// Aqui a decisão vem do próprio painel de mensagens:
// - o painel precisa estar renderizado (display diferente de none, com largura
//   e altura reais e dentro da janela);
// - a marca usa como watermark a ÚLTIMA mensagem recebida que está dentro da
//   área visível do painel. O que está abaixo da dobra (ou acima) não é
//   marcado, e conversas diferentes não são afetadas;
// - a resposta do backend é autoritativa para aquela conversa e só é aplicada
//   se ainda for a requisição mais recente (sem corrida com respostas antigas).

import { useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';

const ESPERA_MS = 600;
const TOLERANCIA_PX = 24;
const MINIMO_PAINEL_PX = 80;

function obterAreaVisivel(scrollAreaRef) {
  const raiz = scrollAreaRef?.current;
  if (!raiz || !raiz.isConnected) return null;
  const estilo = window.getComputedStyle(raiz);
  if (estilo.display === 'none' || estilo.visibility === 'hidden' || estilo.opacity === '0') return null;

  const viewport = raiz.querySelector('[data-radix-scroll-area-viewport]') || raiz;
  const caixa = viewport.getBoundingClientRect();
  if (caixa.width < MINIMO_PAINEL_PX || caixa.height < MINIMO_PAINEL_PX) return null;

  const alturaJanela = window.innerHeight || caixa.bottom;
  const topo = Math.max(caixa.top, 0);
  const base = Math.min(caixa.bottom, alturaJanela);
  if (base - topo < MINIMO_PAINEL_PX) return null;

  return { viewport, topo, base };
}

function ultimaRecebidaVisivel({ viewport, topo, base }, mensagens) {
  const recebidas = (mensagens || []).filter(
    (m) => m.remetente === 'cliente' && m.id && !/^(temp_|tmp_)/.test(m.id)
  );
  if (!recebidas.length) return null;

  const elementos = new Map();
  viewport.querySelectorAll('[data-msg-id]').forEach((el) => {
    const id = el.getAttribute('data-msg-id');
    if (id && !elementos.has(id)) elementos.set(id, el);
  });

  let ultima = null;
  for (const mensagem of recebidas) {
    const el = elementos.get(String(mensagem.id));
    if (!el) continue;
    const retangulo = el.getBoundingClientRect();
    if (retangulo.bottom <= topo + TOLERANCIA_PX) continue; // acima da área visível
    if (retangulo.top >= base - TOLERANCIA_PX) break; // abaixo: ainda não vista
    ultima = mensagem;
  }
  return ultima;
}

export function useLeituraVisivel({ conversaId, mensagens, scrollAreaRef, ativo, aoConfirmar }) {
  const sequenciaRef = useRef(0);
  const enviadoRef = useRef(null);
  const timerRef = useRef(null);
  const mensagensRef = useRef(mensagens);
  const confirmarRef = useRef(aoConfirmar);

  mensagensRef.current = mensagens;
  confirmarRef.current = aoConfirmar;

  useEffect(() => {
    enviadoRef.current = null;
  }, [conversaId]);

  useEffect(() => {
    if (!ativo || !conversaId) return;
    let cancelado = false;

    const conferir = () => {
      if (cancelado) return;
      if (document.visibilityState !== 'visible') return;

      const area = obterAreaVisivel(scrollAreaRef);
      if (!area) return;

      const mensagem = ultimaRecebidaVisivel(area, mensagensRef.current);
      if (!mensagem) return;

      const anterior = enviadoRef.current;
      if (anterior && anterior.conversaId === conversaId && anterior.mensagemId === mensagem.id) return;

      const sequencia = ++sequenciaRef.current;
      enviadoRef.current = { conversaId, mensagemId: mensagem.id };

      base44.functions
        .invoke('marcarConversaVistaBatePapo', { conversa_id: conversaId, mensagem_id: mensagem.id })
        .then((resposta) => {
          // Resposta de uma leitura anterior não sobrescreve a atual.
          if (cancelado || sequencia !== sequenciaRef.current) return;
          const dados = resposta?.data || {};
          if (typeof dados.nao_visualizadas === 'number') {
            confirmarRef.current?.({
              conversaId,
              naoVisualizadas: dados.nao_visualizadas,
              vistaAte: dados.vista_ate || null,
            });
          }
        })
        .catch(() => {
          // Falhou: libera para tentar de novo na próxima checagem.
          if (!cancelado) enviadoRef.current = anterior;
        });
    };

    const agendar = () => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(conferir, ESPERA_MS);
    };

    agendar();
    const viewport = scrollAreaRef?.current?.querySelector('[data-radix-scroll-area-viewport]');
    viewport?.addEventListener('scroll', agendar, { passive: true });
    window.addEventListener('resize', agendar);
    document.addEventListener('visibilitychange', agendar);

    return () => {
      cancelado = true;
      clearTimeout(timerRef.current);
      viewport?.removeEventListener('scroll', agendar);
      window.removeEventListener('resize', agendar);
      document.removeEventListener('visibilitychange', agendar);
    };
  }, [ativo, conversaId, mensagens, scrollAreaRef]);
}

export default useLeituraVisivel;