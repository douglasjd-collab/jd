import { useCallback, useRef, useState } from 'react';
import { aplicarRecebimento, aplicarConfirmacao, recebimentoValido } from './indicadoresConversa';

const VAZIO = { naoVisualizadas: {}, pendentes: {} };
export function useContadoresConversa() {
  const [contadoresConversa, setContadoresConversa] = useState(VAZIO);
  const versoesLeitura = useRef(new Map());
  const eventos = useRef(new Set());

  const avancarVersao = useCallback(id => {
    if (id) versoesLeitura.current.set(id,(versoesLeitura.current.get(id)||0)+1);
  },[]);
  const registrarRecebimento = useCallback(m => {
    if (!recebimentoValido(m)) return;
    const chave = m.conversa_id+'|'+(m.whatsapp_message_id || m.id);
    if (eventos.current.has(chave)) return;
    eventos.current.add(chave);
    if (eventos.current.size > 3000) eventos.current.delete(eventos.current.values().next().value);
    avancarVersao(m.conversa_id);
    setContadoresConversa(prev=>aplicarRecebimento(prev,m));
  },[avancarVersao]);

  // Nunca apagar o badge apenas por selecionar uma conversa. O painel visível
  // mede a leitura e a função confirma o watermark real.
  const aplicarLeituraConfirmada = useCallback(({conversaId,naoVisualizadas,vistaAte})=>{
    if (!conversaId || typeof naoVisualizadas !== 'number' || !vistaAte) return;
    avancarVersao(conversaId);
    setContadoresConversa(prev=>aplicarConfirmacao(prev,conversaId,vistaAte,'leitura',Math.max(0,naoVisualizadas)));
  },[avancarVersao]);

  const registrarRespostaConfirmada = useCallback(({conversaId,dataResposta}={})=>{
    if (!conversaId || !dataResposta) return;
    avancarVersao(conversaId);
    setContadoresConversa(prev=>aplicarConfirmacao(prev,conversaId,dataResposta,'resposta'));
  },[avancarVersao]);

  const registrarResolucaoLigacao = useCallback(({conversaId,resolucao_ligacao_ate,pendente}={})=>{
    if (!conversaId || !resolucao_ligacao_ate) return;
    avancarVersao(conversaId);
    setContadoresConversa(prev=>pendente === false ? aplicarConfirmacao(prev,conversaId,resolucao_ligacao_ate,'ligacao') : prev);
  },[avancarVersao]);

  return {contadoresConversa,setContadoresConversa,versoesLeitura,aplicarLeituraConfirmada,registrarRespostaConfirmada,registrarRecebimento,registrarResolucaoLigacao,
    naoVisualizadasPorConversa:contadoresConversa.naoVisualizadas || {},pendentesPorConversa:contadoresConversa.pendentes || {}};
}
export default useContadoresConversa;
