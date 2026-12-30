const tempo = v => Date.parse(v || '') || 0;
export function recebimentoValido(m) {
  return m?.remetente === 'cliente' && !!m.id && !!m.conversa_id && !!tempo(m.data_envio) &&
    !m.mensagem_tecnica && !['reaction','reacao'].includes(m.tipo_conteudo) && m.status !== 'erro';
}
export function aplicarRecebimento(prev, m) {
  const id = m.conversa_id;
  const pend = prev.pendentes?.[id] || {};
  const corte = Math.max(tempo(pend.respostaConfirmadaEm),tempo(pend.vistaAte),tempo(pend.resolucaoAte));
  if (tempo(m.data_envio) <= corte || tempo(m.data_envio) <= tempo(pend.ultimaRecebidaEm)) return prev;
  // Se a contagem já foi reconciliada até esse evento, não conte outra vez.
  if (pend.remetente === 'cliente' && tempo(m.data_envio) <= tempo(pend.data)) return prev;
  return {naoVisualizadas:{...prev.naoVisualizadas,[id]:(prev.naoVisualizadas?.[id] || 0)+1},
    pendentes:{...prev.pendentes,[id]:{...pend,quantidade:1,data:m.data_envio,remetente:'cliente',ultimaRecebidaEm:m.data_envio}}};
}
export function aplicarConfirmacao(prev, id, ate, tipo, quantidade) {
  const p = prev.pendentes?.[id] || {};
  const recebidoDepois = Math.max(tempo(p.ultimaRecebidaEm),p.remetente === 'cliente' ? tempo(p.data) : 0) > tempo(ate);
  if (tipo === 'leitura') {
    if (tempo(p.vistaAte) > tempo(ate)) return prev;
    return {...prev,naoVisualizadas:{...prev.naoVisualizadas,[id]:recebidoDepois ? Math.max(1,quantidade) : quantidade},
      pendentes:{...prev.pendentes,[id]:{...p,vistaAte:ate}}};
  }
  const campo = tipo === 'ligacao' ? 'resolucaoAte' : 'respostaConfirmadaEm';
  if (tempo(p[campo]) > tempo(ate)) return prev;
  return {naoVisualizadas:{...prev.naoVisualizadas,[id]:recebidoDepois ? Math.max(1,prev.naoVisualizadas?.[id]||0) : 0},
    pendentes:{...prev.pendentes,[id]:{...p,[campo]:ate,quantidade:recebidoDepois ? 1 : 0}}};
}
