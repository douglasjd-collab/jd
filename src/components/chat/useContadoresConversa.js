// Estado dos dois alertas do cartão da conversa no Bate-Papo:
// - badge verde: mensagens do cliente ainda não visualizadas no CRM;
// - relógio laranja: cliente aguardando resposta humana.
//
// A tela reage no ato, sem esperar a rodada de contagem:
// - ao abrir a conversa o badge verde zera e o cartão já mostra "Aguardando
//   resposta" (o cliente falou por último);
// - quando o provedor confirma a resposta, os dois alertas zeram.
//
// Cada mudança local sobe a versão de leitura da conversa, então uma rodada de
// contagem iniciada antes não devolve o valor que o atendente já resolveu.
import { useCallback, useEffect, useRef, useState } from 'react';

const VAZIO = { naoVisualizadas: {}, pendentes: {} };

export function useContadoresConversa(conversaSelecionadaId) {
  const [contadoresConversa, setContadoresConversa] = useState(VAZIO);
  const versoesLeitura = useRef(new Map());

  const avancarVersao = useCallback((conversaId) => {
    if (!conversaId) return;
    versoesLeitura.current.set(conversaId, (versoesLeitura.current.get(conversaId) || 0) + 1);
  }, []);

  // Leitura confirmada pelo backend: ajusta SOMENTE o contador da conversa alvo
  // com o valor autoritativo. A pendência (relógio laranja) não é tocada aqui.
  const aplicarLeituraConfirmada = useCallback(({ conversaId, naoVisualizadas }) => {
    if (!conversaId || typeof naoVisualizadas !== 'number') return;
    avancarVersao(conversaId);
    setContadoresConversa(prev => ({
      naoVisualizadas: { ...(prev?.naoVisualizadas || {}), [conversaId]: Math.max(0, naoVisualizadas) },
      pendentes: prev?.pendentes || {},
    }));
  }, [avancarVersao]);

  // Abrir a conversa é a leitura no CRM: o badge verde sai na hora e o cartão
  // passa a mostrar o relógio de "Aguardando resposta".
  useEffect(() => {
    if (!conversaSelecionadaId) return;
    avancarVersao(conversaSelecionadaId);
    setContadoresConversa(prev => {
      if (!prev?.naoVisualizadas?.[conversaSelecionadaId]) return prev;
      return {
        naoVisualizadas: { ...prev.naoVisualizadas, [conversaSelecionadaId]: 0 },
        pendentes: prev?.pendentes || {},
      };
    });
  }, [conversaSelecionadaId, avancarVersao]);

  // Resposta confirmada pelo provedor: a conversa não espera mais nada.
  const registrarRespostaConfirmada = useCallback(({ conversaId, dataResposta } = {}) => {
    if (!conversaId) return;
    avancarVersao(conversaId);
    setContadoresConversa(prev => ({
      naoVisualizadas: { ...(prev?.naoVisualizadas || {}), [conversaId]: 0 },
      pendentes: {
        ...(prev?.pendentes || {}),
        [conversaId]: { quantidade: 0, respostaConfirmadaEm: dataResposta },
      },
    }));
  }, [avancarVersao]);

  return {
    contadoresConversa,
    setContadoresConversa,
    naoVisualizadasPorConversa: contadoresConversa.naoVisualizadas || {},
    pendentesPorConversa: contadoresConversa.pendentes || {},
    versoesLeitura,
    aplicarLeituraConfirmada,
    registrarRespostaConfirmada,
  };
}

export default useContadoresConversa;