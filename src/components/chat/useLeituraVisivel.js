// Marca leitura no CRM com base no que está REALMENTE visível na tela.
//
// Regras (mantidas do modelo aprovado):
// - a decisão vem do próprio painel de mensagens (renderizado, com tamanho real
//   e dentro da janela), não de largura fixa de tela nem de foco da janela;
// - o watermark é a ÚLTIMA mensagem recebida que está à vista. O que está abaixo
//   da dobra não é marcado e conversas diferentes não são afetadas;
// - a resposta do backend é autoritativa para aquela conversa e só é aplicada
//   se ainda for a mais recente (guarda monotônica do watermark).
//
// Correções de persistência:
// - o envio NÃO é mais deduplicado antes de confirmar. Deduplica-se apenas o
//   pedido em andamento (evita duplicidade) e a confirmação já obtida. Falha,
//   resposta sem contador ou resposta de uma execução antiga liberam nova
//   tentativa — antes o badge ficava preso para sempre;
// - a confirmação não é mais descartada quando o efeito reinicia (o array de
//   mensagens muda de identidade a cada refetch). O resultado é aplicado à
//   conversa que o pediu, desde que ela continue aberta;
// - quando a lista está no fim, a mensagem mais recente conta como visível
//   mesmo que o balão não tenha data-msg-id (grupo de imagens, mídia), o que
//   antes deixava o watermark uma mensagem atrás e o verde preso em 1.

import { useEffect, useRef } from 'react';
import { base44 } from '@/api/base44Client';

const ESPERA_MS = 600;
const TOLERANCIA_PX = 24;
const MINIMO_PAINEL_PX = 80;
const MARGEM_FIM_PX = 48;
const MAX_TENTATIVAS = 3;
const ESPERA_NOVA_TENTATIVA_MS = 20000;

const tempoDe = (mensagem) => {
  const bruto = mensagem?.data_envio || mensagem?.created_date;
  const t = bruto ? new Date(bruto).getTime() : 0;
  return Number.isFinite(t) ? t : 0;
};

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

function noFimDaLista(viewport) {
  if (!viewport) return false;
  const distancia = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
  return Number.isFinite(distancia) && distancia <= MARGEM_FIM_PX;
}

function recebidasOrdenadas(mensagens) {
  return (mensagens || [])
    .filter((m) => m && m.remetente === 'cliente' && m.id && !/^(temp_|tmp_)/.test(m.id))
    .sort((a, b) => tempoDe(a) - tempoDe(b));
}

function ultimaRecebidaVisivel({ viewport, topo, base }, mensagens) {
  const recebidas = recebidasOrdenadas(mensagens);
  if (!recebidas.length) return null;

  // Lista no fim: a última recebida está à vista por definição. Cobre balões
  // sem data-msg-id (grupo de imagens, mídia) que antes ficavam de fora.
  if (noFimDaLista(viewport)) return recebidas[recebidas.length - 1];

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
  const mensagensRef = useRef(mensagens);
  const confirmarRef = useRef(aoConfirmar);
  const conversaRef = useRef(conversaId);
  // Pedido em voo (evita disparar o mesmo duas vezes).
  const emAndamentoRef = useRef(null);
  // Última confirmação real: { conversaId, mensagemId, vistaAte }.
  const confirmadoRef = useRef(null);
  const tentativasRef = useRef(0);
  const timerRef = useRef(null);
  const retryRef = useRef(null);
  const montadoRef = useRef(true);

  mensagensRef.current = mensagens;
  confirmarRef.current = aoConfirmar;

  useEffect(() => {
    montadoRef.current = true;
    return () => {
      montadoRef.current = false;
      clearTimeout(timerRef.current);
      clearTimeout(retryRef.current);
    };
  }, []);

  // Troca de conversa: zera tudo o que era da conversa anterior.
  useEffect(() => {
    conversaRef.current = conversaId;
    emAndamentoRef.current = null;
    confirmadoRef.current = null;
    tentativasRef.current = 0;
    clearTimeout(retryRef.current);
  }, [conversaId]);

  // Assinatura estável: quantidade + última mensagem. Muda quando entra
  // mensagem nova; recibos/refetch não reiniciam a marcação em andamento.
  const assinatura = `${(mensagens || []).length}:${(mensagens || []).at(-1)?.id || ''}`;

  useEffect(() => {
    if (!ativo || !conversaId) return;
    tentativasRef.current = 0;

    const agendarNovaTentativa = () => {
      if (tentativasRef.current >= MAX_TENTATIVAS) return;
      tentativasRef.current += 1;
      clearTimeout(retryRef.current);
      retryRef.current = setTimeout(() => {
        if (montadoRef.current) conferir();
      }, ESPERA_NOVA_TENTATIVA_MS);
    };

    const conferir = () => {
      if (!montadoRef.current) return;
      if (document.visibilityState !== 'visible') return;

      const area = obterAreaVisivel(scrollAreaRef);
      if (!area) return;

      const mensagem = ultimaRecebidaVisivel(area, mensagensRef.current);
      if (!mensagem) return;

      const conversa = conversaRef.current;
      if (!conversa) return;

      const confirmado = confirmadoRef.current;
      if (confirmado && confirmado.conversaId === conversa && confirmado.mensagemId === mensagem.id) return;

      const andamento = emAndamentoRef.current;
      if (andamento && andamento.conversaId === conversa && andamento.mensagemId === mensagem.id) return;

      const alvo = mensagem.id;
      emAndamentoRef.current = { conversaId: conversa, mensagemId: alvo };

      base44.functions
        .invoke('marcarConversaVistaBatePapo', { conversa_id: conversa, mensagem_id: alvo })
        .then((resposta) => {
          if (emAndamentoRef.current?.mensagemId === alvo) emAndamentoRef.current = null;
          if (!montadoRef.current) return;
          // A conversa mudou enquanto a resposta vinha: não aplica em outra.
          if (conversaRef.current !== conversa) return;

          const dados = resposta?.data || {};
          if (typeof dados.nao_visualizadas !== 'number') {
            // Sem contador confiável: preserva o valor anterior e tenta de novo.
            agendarNovaTentativa();
            return;
          }

          const anterior = confirmadoRef.current;
          const vistaAnterior = anterior?.conversaId === conversa ? tempoDe({ data_envio: anterior.vistaAte }) : 0;
          const vistaNova = tempoDe({ data_envio: dados.vista_ate });
          if (vistaAnterior && vistaNova && vistaNova < vistaAnterior) return;

          confirmadoRef.current = { conversaId: conversa, mensagemId: alvo, vistaAte: dados.vista_ate || null };
          tentativasRef.current = 0;
          clearTimeout(retryRef.current);
          confirmarRef.current?.({
            conversaId: conversa,
            naoVisualizadas: dados.nao_visualizadas,
            vistaAte: dados.vista_ate || null,
          });
        })
        .catch(() => {
          if (emAndamentoRef.current?.mensagemId === alvo) emAndamentoRef.current = null;
          if (!montadoRef.current) return;
          // Falhou: libera a mensagem para nova tentativa (limitada).
          agendarNovaTentativa();
        });
    };

    const agendar = () => {
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(conferir, ESPERA_MS);
    };

    agendar();
    const viewport = scrollAreaRef?.current?.querySelector('[data-radix-scroll-area-viewport]');
    const observador = typeof ResizeObserver === 'function' ? new ResizeObserver(agendar) : null;
    if (viewport) observador?.observe(viewport);
    viewport?.addEventListener('scroll', agendar, { passive: true });
    window.addEventListener('resize', agendar);
    document.addEventListener('visibilitychange', agendar);

    return () => {
      clearTimeout(timerRef.current);
      observador?.disconnect();
      viewport?.removeEventListener('scroll', agendar);
      window.removeEventListener('resize', agendar);
      document.removeEventListener('visibilitychange', agendar);
    };
  }, [ativo, conversaId, scrollAreaRef, assinatura]);
}

export default useLeituraVisivel;