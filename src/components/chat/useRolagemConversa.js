import React from 'react';

const MARGEM_FIM_PX = 120;

/**
 * Controla a rolagem do histórico do Bate-Papo:
 * - acompanha o fim apenas quando o usuário já está no fim (ou acabou de enviar);
 * - guarda a posição de cada conversa e reabre no mesmo ponto;
 * - mantém a posição ao carregar mensagens anteriores.
 */
export default function useRolagemConversa({ scrollAreaRef, mensagens, conversaId }) {
  const pertoDoFimRef = React.useRef(true);
  const posicoesRef = React.useRef(new Map());
  const conversaAtualRef = React.useRef(null);
  const restauracaoRef = React.useRef(null);
  const anterioresRef = React.useRef(null);

  const obterViewport = React.useCallback(
    () => scrollAreaRef.current?.querySelector('[data-radix-scroll-area-viewport]') || null,
    [scrollAreaRef]
  );

  const atualizarPertoDoFim = React.useCallback((viewport) => {
    if (!viewport) return;
    pertoDoFimRef.current =
      viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= MARGEM_FIM_PX;
  }, []);

  const guardarPosicao = React.useCallback((viewport) => {
    const id = conversaAtualRef.current;
    if (id && viewport) posicoesRef.current.set(id, { scrollTop: viewport.scrollTop });
  }, []);

  const fazerScrollParaFim = React.useCallback(() => {
    const viewport = obterViewport();
    if (!viewport) return;
    requestAnimationFrame(() => {
      viewport.scrollTop = viewport.scrollHeight;
      pertoDoFimRef.current = true;
      guardarPosicao(viewport);
    });
  }, [obterViewport, guardarPosicao]);

  // Observa a rolagem do usuário. A área do chat só existe depois de abrir uma
  // conversa, então escutamos no documento (captura): funciona mesmo quando o
  // viewport nasce depois e não depende de um único elemento.
  React.useEffect(() => {
    const aoRolar = () => {
      const viewport = obterViewport();
      if (!viewport) return;
      atualizarPertoDoFim(viewport);
      guardarPosicao(viewport);
    };
    document.addEventListener('scroll', aoRolar, true);
    return () => document.removeEventListener('scroll', aoRolar, true);
  }, [obterViewport, atualizarPertoDoFim, guardarPosicao]);

  // Troca de conversa: prepara a restauração da posição anterior.
  React.useEffect(() => {
    conversaAtualRef.current = conversaId || null;
    if (!conversaId) {
      restauracaoRef.current = null;
      return;
    }
    const salva = posicoesRef.current.get(conversaId);
    if (salva && salva.scrollTop > 0) {
      restauracaoRef.current = salva.scrollTop;
      pertoDoFimRef.current = false;
    } else {
      restauracaoRef.current = null;
      pertoDoFimRef.current = true;
    }
  }, [conversaId]);

  // Atualizações do histórico: restaura posição salva ou acompanha o fim.
  React.useEffect(() => {
    if (!mensagens.length) return;
    const viewport = obterViewport();

    const anteriores = anterioresRef.current;
    if (anteriores && viewport) {
      requestAnimationFrame(() => {
        viewport.scrollTop = viewport.scrollHeight - anteriores.scrollHeight + anteriores.scrollTop;
        anterioresRef.current = null;
        atualizarPertoDoFim(viewport);
        guardarPosicao(viewport);
      });
      return;
    }

    const restauracao = restauracaoRef.current;
    if (restauracao != null && viewport) {
      restauracaoRef.current = null;
      // Dois frames: o primeiro já mediu a altura das mensagens renderizadas.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const limite = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        viewport.scrollTop = Math.min(restauracao, limite);
        atualizarPertoDoFim(viewport);
        guardarPosicao(viewport);
      }));
      return;
    }

    const ultima = mensagens[mensagens.length - 1];
    const envioProprio = !!ultima && ultima.remetente === 'vendedor'
      && String(ultima.id || '').startsWith('temp_');
    // Decide pela posição real do scroll na tela, não apenas pelo último evento:
    // lendo o histórico, nenhuma mensagem nova pode puxar a tela para o fim.
    const noFim = viewport
      ? viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= MARGEM_FIM_PX
      : pertoDoFimRef.current;
    if (noFim || envioProprio) fazerScrollParaFim();
  }, [mensagens, obterViewport, atualizarPertoDoFim, guardarPosicao, fazerScrollParaFim]);

  const prepararCarregarAnteriores = React.useCallback(() => {
    const viewport = obterViewport();
    if (viewport) {
      anterioresRef.current = { scrollHeight: viewport.scrollHeight, scrollTop: viewport.scrollTop };
    }
  }, [obterViewport]);

  return { pertoDoFimRef, fazerScrollParaFim, prepararCarregarAnteriores };
}