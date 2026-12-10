import React from 'react';
import { controlarHistorico } from './rolagemHistorico';

export default function useRolagemConversa({ scrollAreaRef, mensagens, conversaId, escopo, sincronizado }) {
  const posicoes = React.useRef(new Map());
  const controle = React.useRef(null);
  const chave = JSON.stringify([escopo, conversaId]);

  React.useLayoutEffect(() => {
    const viewport = scrollAreaRef.current?.querySelector('[data-radix-scroll-area-viewport]');
    if (!conversaId || !viewport) return;
    const c = controlarHistorico(viewport, posicoes.current, chave);
    controle.current = c;
    viewport.addEventListener('scroll', c.registrarRolagem);
    const observer = new ResizeObserver(c.alinhar);
    observer.observe(viewport);
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild);
    return () => {
      viewport.removeEventListener('scroll', c.registrarRolagem);
      observer.disconnect();
      controle.current = null;
    };
  }, [chave, conversaId, scrollAreaRef]);

  const ultima = mensagens.at(-1)?.id;
  React.useLayoutEffect(() => {
    controle.current?.atualizar(ultima, sincronizado);
  }, [chave, ultima, mensagens, sincronizado]);

  return {
    irAoFim: () => controle.current?.irAoFim(),
    iniciarBusca: () => controle.current?.iniciarNavegacao(),
  };
}
