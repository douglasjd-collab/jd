const tempo = v => Date.parse(v || '') || 0;
export function recebimentoValido(m) {
  return m?.remetente === 'cliente' && !!m.id && !!m.conversa_id && !!tempo(m.data_envio) &&
    !m.mensagem_tecnica && !['reaction','reacao'].includes(m.tipo_conteudo) && m.status !== 'erro';
}
export function aplicarRecebimento(prev, m) {
  const id = m.conversa_id;
  const pend = prev.pendentes?.[id] || {};
  const corte = Math.max(tempo(pend.respostaConfirmadaEm),tempo(pend.vistaAte),tempo(pend.resolucaoAte));
  const t=tempo(m.data_envio);
  if (t <= corte || t <= tempo(pend.contagemAte)) return prev;
  // IDs são deduplicados pelo hook; dois áudios com o mesmo segundo, ou
  // entregues fora de ordem, continuam sendo duas mensagens distintas.
  const ultima=tempo(pend.ultimaRecebidaEm)>t?pend.ultimaRecebidaEm:m.data_envio;
  return {naoVisualizadas:{...prev.naoVisualizadas,[id]:(prev.naoVisualizadas?.[id] || 0)+1},
    pendentes:{...prev.pendentes,[id]:{...pend,quantidade:1,data:ultima,remetente:'cliente',ultimaRecebidaEm:ultima}}};
}

export function contagemCobreResumo(c,ref) {
  if(!ref || c.status==='encerrada' || c.ultimo_remetente!=='cliente') return true;
  return tempo(c.data_ultima_mensagem)<=Math.max(tempo(ref.ultima_evento),tempo(ref.ultima_cliente),tempo(ref.vista_ate),tempo(ref.ultima_humana),tempo(ref.resolucao_ate));
}

// A leitura e a última mensagem realmente encontradas pelo servidor são
// referências separadas do resumo da lista (que pode chegar antes do histórico).
export function aplicarContagemServidor(prev,c,v,p,ref) {
  const id=c.id, anterior=prev.pendentes?.[id]||{};
  const ultima=ref?.ultima_cliente || null;
  const vista=ref?.vista_ate || anterior.vistaAte;
  const resposta=ref?.ultima_humana || anterior.respostaConfirmadaEm;
  const resolucao=ref?.resolucao_ate || anterior.resolucaoAte;
  const corte=Math.max(tempo(vista),tempo(resposta),tempo(resolucao));
  const ultimaEsperada=tempo(anterior.ultimaRecebidaEm);
  // Resultados que ainda não viram a mensagem conhecida não podem zerar o badge.
  if (!contagemCobreResumo(c,ref) || (c.status!=='encerrada' && ref && ultimaEsperada>Math.max(tempo(ultima),corte))) return prev;
  const maxData=(a,b)=>tempo(a)>tempo(b)?a:b;
  return {naoVisualizadas:{...prev.naoVisualizadas,[id]:Math.max(0,v)},pendentes:{...prev.pendentes,[id]:{
    ...anterior,quantidade:Math.max(0,p),data:c.data_ultima_mensagem,remetente:c.ultimo_remetente,
    contagemConfirmada:true,contagemAte:maxData(anterior.contagemAte,ultima || (c.ultimo_remetente==='cliente'?c.data_ultima_mensagem:null)),
    resumoConfirmadoAte:c.data_ultima_mensagem,
    vistaAte:maxData(anterior.vistaAte,vista),respostaConfirmadaEm:maxData(anterior.respostaConfirmadaEm,resposta),resolucaoAte:maxData(anterior.resolucaoAte,resolucao),
  }}};
}

export function estadoIndicador(c,quantidade,p={}) {
  if(c.status==='encerrada')return {quantidade:0,verde:false,leituraConfirmada:true};
  const corte=Math.max(tempo(p.vistaAte),tempo(p.respostaConfirmadaEm),tempo(p.resolucaoAte),tempo(c.resolucao_ligacao_ate));
  const recebida=Math.max(tempo(p.ultimaRecebidaEm),c.ultimo_remetente==='cliente'?tempo(c.data_ultima_mensagem):0);
  const novaNoResumo=c.ultimo_remetente==='cliente' && p.contagemConfirmada && recebida>Math.max(corte,tempo(p.contagemAte),tempo(p.resumoConfirmadoAte));
  const verde=(quantidade||0)>0||novaNoResumo;
  const leituraConfirmada=!verde && quantidade===0 && (recebida<=corte || (p.contagemConfirmada && recebida<=Math.max(tempo(p.contagemAte),tempo(p.resumoConfirmadoAte))));
  return {quantidade,verde,leituraConfirmada};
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
