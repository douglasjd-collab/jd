// Hook que orquestra a fila de envio assíncrono do Bate-Papo.
//
// - Adiciona cada envio (texto ou mídia) na lista de mensagens imediatamente
//   com um tempId único e fila_envio_estado = 'preparando'. O atendente pode
//   continuar digitando e enviando outras mensagens na mesma conversa.
// - Processa cada item em background:
//     preparando → carregando (ler arquivo p/ base64, progresso real do FileReader)
//     → na_fila → enviando (invoke 'enviarMensagemWhatsapp') → enviada|falhou
// - Em sucesso, substitui o tempId pelo ID real retornado pelo backend, sem
//   recarregar a lista inteira (atualiza só aquele item no cache).
// - Falhas: estado 'falhou', com motivo, botões de tentar novamente / cancelar.
// - Idempotência: tempId único por item, nunca reusado. Não há isSending global.
//
// Não altera o backend (enviarMensagemWhatsapp já atende texto e mídia).

import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import * as fila from './filaEnvioStore';
import { construirBolhaOtimista } from './bolhaOtimista';
import { enviarWhatsappDireto } from './envioWhatsappDireto';

const QKEY_PREFIX = 'mensagens-whatsapp';

function qkey(conversaId) {
  return [QKEY_PREFIX, conversaId];
}

// Traduz MIME/Tipo para o tipo_conteudo exibido na bolha
function tipoConteudoDe(arquivo) {
  if (!arquivo) return 'texto';
  const tipo = arquivo.tipo || '';
  if (tipo === 'image/webp') return 'sticker';
  if (tipo.startsWith('image')) return 'imagem';
  if (tipo.startsWith('audio')) return 'audio';
  if (tipo.startsWith('video')) return 'video';
  if (tipo.includes('pdf')) return 'pdf';
  return 'documento';
}

// Adiciona/atualiza um item no cache de mensagens da conversa (sem recarregar)
function setMensagemCache(queryClient, conversaId, updater) {
  const key = qkey(conversaId);
  queryClient.setQueryData(key, (old = []) => updater(old));
}

function substituirTempIdPorReal(queryClient, conversaId, tempId, realId, extras) {
  const key = qkey(conversaId);
  queryClient.setQueryData(key, (old = []) => {
    if (!Array.isArray(old)) return old;
    const idx = old.findIndex((m) => m.id === tempId);
    if (idx < 0) return old;
    const idFinal = realId || tempId;
    const whatsappId = extras?.whatsapp_message_id;
    const mesmoRegistro = (m) => m.id === realId ||
      (whatsappId && m.whatsapp_message_id === whatsappId);
    const existente = old.find((m, i) => i !== idx && mesmoRegistro(m));
    const prioridade = { pendente: 0, enviada: 1, entregue: 2, lida: 3 };
    const status = existente && (prioridade[existente.status] ?? -1) > (prioridade[extras?.status] ?? -1)
      ? existente.status : extras?.status;
    const patched = {
      ...old[idx], ...extras, ...existente, id: existente?.id || idFinal,
      status: status || existente?.status || old[idx].status,
      fila_envio_estado: null, fila_envio_progresso: null, fila_envio_erro: null,
    };
    return old.flatMap((m, i) => {
      if (i === idx) return [patched];
      return mesmoRegistro(m) ? [] : [m];
    });
  });
}

function atualizarEnvioCache(queryClient, envio) {
  // emit() pode ser reentrante: outro ouvinte já avançou o mesmo envio.
  if (!envio) return;
  envio = fila.getEnvio(envio.tempId);
  if (!envio) return;
  const key = qkey(envio.conversaId);
  queryClient.setQueryData(key, (old = []) => {
    if (!Array.isArray(old)) return old;
    const idx = old.findIndex((m) => m.id === envio.tempId);
    if (idx < 0) return old;
    const novo = [...old];
    const confirmado = ['enviada', 'entregue', 'lida'].includes(envio.estado);
    novo[idx] = { ...novo[idx],
      ...(confirmado ? { status: envio.estado, whatsapp_message_id: envio.whatsappId || novo[idx].whatsapp_message_id } : {}),
      fila_envio_estado: confirmado ? null : envio.estado,
      fila_envio_progresso: confirmado ? null : envio.progresso,
      fila_envio_erro: confirmado ? null : envio.erro,
      fila_envio_pode_reenviar: envio.podeReenviar,
    };
    return novo;
  });
}

function removerEnvioCache(queryClient, conversaId, tempId) {
  const key = qkey(conversaId);
  queryClient.setQueryData(key, (old = []) => {
    if (!Array.isArray(old)) return old;
    return old.filter((m) => m.id !== tempId);
  });
}

// Limites de tamanho/formato por tipo (validação client-side antes do upload).
const MAX_TAMANHO_POR_TIPO = {
  imagem: 16 * 1024 * 1024,   // 16 MB
  audio: 30 * 1024 * 1024,    // 30 MB
  video: 100 * 1024 * 1024,   // 100 MB
  pdf: 100 * 1024 * 1024,
  documento: 100 * 1024 * 1024,
  sticker: 1 * 1024 * 1024,
  texto: Infinity,
};

function validarAntesDeEnviar(envio) {
  if (envio.tipo !== 'texto' && envio.arquivo) {
    const limite = MAX_TAMANHO_POR_TIPO[envio.tipo] || MAX_TAMANHO_POR_TIPO.documento;
    if (envio.arquivo.tamanho && envio.arquivo.tamanho > limite) {
      const mbMax = (limite / (1024 * 1024)).toFixed(0);
      throw new Error(`Arquivo excede o limite de ${mbMax} MB para este tipo (${envio.tipo}).`);
    }
  }
  if (!envio.texto?.trim() && !envio.arquivo) {
    throw new Error('Mensagem ou arquivo obrigatório');
  }
}

/**
 * Hook principal. Recebe o usuário e a conversa atual para resolver o destino.
 * Retorna { enqueue, cancelar, reenviar, getStatus }.
 *
 * enqueue() retorna imediatamente — o pipeline roda em background.
 */
const enviosEmCurso = new Map();
export function useFilaEnvio({ aoConfirmarEnvio } = {}) {
  const queryClient = useQueryClient();
  const aoConfirmarEnvioRef = useRef(aoConfirmarEnvio);
  aoConfirmarEnvioRef.current = aoConfirmarEnvio;
  const iniciar = useCallback((tempId) => {
    if (enviosEmCurso.has(tempId)) return;
    const ctrl = new AbortController();
    enviosEmCurso.set(tempId, ctrl);
    void rodarPipeline(tempId, queryClient, ctrl, aoConfirmarEnvioRef)
      .finally(() => enviosEmCurso.delete(tempId));
  }, [queryClient]);

  const enqueue = useCallback((input) => {
    // input: { conversaId, texto, arquivo, mensagemParaResponder, usuarioNome, empresaId, numeroCliente, whatsappIdDestino, conversa }
    const tipo = input.arquivo ? tipoConteudoDe(input.arquivo) : 'texto';
    const envioInput = {
      conversaId: input.conversaId,
      tipo,
      texto: input.texto || '',
      arquivo: input.arquivo || null,
      mensagemParaResponder: input.mensagemParaResponder || null,
      usuarioNome: input.usuarioNome || '',
      empresaId: input.empresaId || null,
      numeroCliente: input.numeroCliente || null,
      whatsappIdDestino: input.whatsappIdDestino || null,
      conversa: input.conversa || null,
    };

    // Validação prévia antes de qualquer upload — falha aqui não cria bolha.
    try {
      validarAntesDeEnviar({ ...envioInput, estado: 'preparando' });
    } catch (e) {
      throw e;
    }

    const tempId = fila.enqueue(envioInput);

    // Adiciona imediatamente a bolha otimista no cache, marcada com o tempId.
    const bolha = construirBolhaOtimista(fila.getEnvio(tempId));
    setMensagemCache(queryClient, envioInput.conversaId, (old) => (bolha ? [...old, bolha] : old));

    iniciar(tempId);
    return tempId;
  }, [queryClient, iniciar]);

  const cancelar = useCallback((tempId) => {
    const envio = fila.getEnvio(tempId);
    if (!envio || !['preparando','carregando','na_fila','falhou'].includes(envio.estado)) return;
    enviosEmCurso.get(tempId)?.abort();
    fila.cancelar(tempId);
    removerEnvioCache(queryClient, envio.conversaId, tempId);
  }, [queryClient]);

  const reenviar = useCallback((tempId) => {
    const anterior = fila.getEnvio(tempId);
    if (!anterior || anterior.estado !== 'falhou' || anterior.podeReenviar === false || enviosEmCurso.has(tempId)) return;
    fila.reenviar(tempId);
    // garantir que a bolha esteja visível novamente com estado preparando
    const envio = fila.getEnvio(tempId);
    if (envio) {
      // se o cache não tem mais a bolha (foi removida por cancelamento),
      // re-cria o item otimista a partir dos metadados do store
      setMensagemCache(queryClient, envio.conversaId, (old) => {
        if (!Array.isArray(old)) return old;
        const existe = old.findIndex((m) => m.id === tempId);
        if (existe >= 0) {
          const copia = [...old];
          copia[existe] = { ...copia[existe], fila_envio_estado: 'preparando', fila_envio_progresso: 0, fila_envio_erro: null };
          return copia;
        }
        // Recria bolha se foi removida
        const bolha = construirBolhaOtimista(envio);
        return bolha ? [...old, bolha] : old;
      });
    }
    iniciar(tempId);
  }, [queryClient, iniciar]);

  const getStatus = useCallback((tempId) => fila.getEnvio(tempId), []);

  return { enqueue, cancelar, reenviar, getStatus };
}

// Pipeline de envio. Executa fora do React (useRef-safe), mas toca no cache
// via queryClient. Roda 1 vez por tempId, controlado pelo hook.
async function rodarPipeline(tempId, queryClient, ctrl, aoConfirmarEnvioRef) {
  const envio0 = fila.getEnvio(tempId);
  if (!envio0) return;
  const etapa = (estado) => {
    fila.patch(tempId, { estado, progresso: 0 });
    atualizarEnvioCache(queryClient, fila.getEnvio(tempId));
  };
  try {
    const data = await enviarWhatsappDireto(base44, {
      conversa: envio0.conversa, empresaId: envio0.empresaId,
      texto: envio0.texto, arquivo: envio0.arquivo, mensagemParaResponder: envio0.mensagemParaResponder,
    }, { signal: ctrl.signal, aoPreparar: () => etapa('carregando'), aoEnviar: () => etapa('enviando') });
    const resp = { data };
    window.dispatchEvent(new CustomEvent('atendimento:resposta-confirmada', {
      detail: { empresaId: envio0.empresaId, conversaId: envio0.conversaId }
    }));
    const realId = resp.data.message_id || null;
    const whatsappId = resp.data.whatsapp_id || null;

    if (envio0.arquivo) {
      const { file, base64, ...metadados } = envio0.arquivo;
      fila.patch(tempId, { arquivo: { ...metadados, url: resp.data.arquivo_url || null } });
    }
    // Stage 3: enviada — substitui o tempId pelo ID real no cache
    fila.setEnviada(tempId, realId, whatsappId, 'enviada');

    // Substitui o tempId pelo realId na cache da conversa
    substituirTempIdPorReal(queryClient, envio0.conversaId, tempId, realId, {
      whatsapp_message_id: whatsappId,
      status: 'enviada',
      provider: resp.data.provider || null,
      ...(resp.data.arquivo_url ? { arquivo_url: resp.data.arquivo_url } : {}),
    });

    // Atualiza SOMENTE a conversa alvo no cache. O resumo devolvido pelo backend
    // já traz responsável e validade de 30 minutos: é o que tira a conversa de
    // "Esperando" e a coloca em atendimento sem recarregar a lista inteira.
    // setQueriesData casa pela chave prefixada (a lista tem usuário/limite na chave).
    const resumoConversa = resp.data.conversa && typeof resp.data.conversa === 'object'
      ? resp.data.conversa : null;
    const dataResposta = resumoConversa?.data_ultima_mensagem || new Date().toISOString();
    const msgExibicao = envio0.texto || (envio0.arquivo?.nome || '');
    queryClient.setQueriesData({ queryKey: ['conversas-whatsapp', envio0.empresaId] }, (old) => {
      if (!Array.isArray(old)) return old;
      return old.map((c) => c.id === envio0.conversaId && !(Date.parse(c.data_ultima_mensagem) > Date.parse(dataResposta))
        ? {
            ...c,
            ...(resumoConversa || {}),
            ultimo_remetente: 'vendedor',
            ultima_mensagem: msgExibicao,
            data_ultima_mensagem: dataResposta,
            respostaConfirmadaEm: dataResposta,
          }
        : c);
    });

    // Envio confirmado: a conversa saiu de "aguardando resposta" de verdade.
    aoConfirmarEnvioRef?.current?.({ conversaId: envio0.conversaId, dataResposta });
  } catch (err) {
    if (['enviada','entregue','lida'].includes(fila.getEnvio(tempId)?.estado)) return;
    if (err?.message === 'Envio cancelado' || ctrl.signal.aborted) {
      fila.cancelar(tempId); // garante estado
      removerEnvioCache(queryClient, envio0.conversaId, tempId);
      return;
    }
    fila.patch(tempId, { estado: 'falhou', erro: err?.message || 'Falha no envio', podeReenviar: err?.podeReenviar === true });
    atualizarEnvioCache(queryClient, fila.getEnvio(tempId) || envio0);
  }
}