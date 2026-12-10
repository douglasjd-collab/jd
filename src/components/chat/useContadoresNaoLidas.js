// Contadores do Bate-Papo, em dois estados independentes por conversa:
//
// - `naoVisualizadas`: quantidade real de mensagens do cliente que ESTE usuário
//   ainda não visualizou no CRM (badge verde numérico).
// - `pendentes`: mensagens do cliente ainda sem resposta humana (relógio laranja).
//
// Regras que este hook garante:
// - Cada rodada ATUALIZA apenas as conversas devolvidas pela API; nunca
//   substitui o mapa inteiro. Lote com falha, resposta sem os mapas ou conversa
//   em `incompletos` preservam o valor anterior em vez de virar zero.
// - Os dois estados são mesclados separadamente: uma falha ao calcular a
//   pendência não apaga a contagem de não visualizadas, e vice-versa.
// - O mapa só é limpo quando muda o escopo (empresa, usuário ou permissões).
// - UMA RODADA POR VEZ: a contagem percorre centenas de conversas e leva alguns
//   segundos. Rodadas sobrepostas (mensagens chegando, foco, envio) saturam o
//   backend — 503 na contagem e erro no restante da tela. Enquanto uma rodada
//   roda, novas solicitações só marcam que há trabalho pendente e uma única
//   rodada extra acontece ao final, já com os dados mais recentes.
// - Aba em segundo plano não recalcula: o retorno do foco dispara a rodada.

import { useEffect, useMemo, useRef } from 'react';
import { base44 } from '@/api/base44Client';

const TAMANHO_LOTE = 500;
const ESPERA_MS = 350;
const ESPERA_EXTRA_MS = 400;

const mapaValido = (mapa) => mapa && typeof mapa === 'object' && !Array.isArray(mapa);

export function useContadoresNaoLidas({
  empresaId,
  user,
  conversas,
  conversaIdsKey,
  revisaoLeitura,
  crmEmFoco,
  versoesLeitura,
  aoAtualizar,
}) {
  const escopo = useMemo(() => {
    if (!empresaId || !user?.id) return null;
    return [
      empresaId,
      user.id,
      user.colaborador_id || '',
      user.perfil || '',
      user.whatsapp_permissoes_json || user.data?.whatsapp_permissoes_json || '',
    ].join('|');
  }, [
    empresaId,
    user?.id,
    user?.colaborador_id,
    user?.perfil,
    user?.whatsapp_permissoes_json,
    user?.data?.whatsapp_permissoes_json,
  ]);
  const escopoRef = useRef(null);
  // Controle de rodada única (sem chamadas sobrepostas).
  const rodandoRef = useRef(false);
  const pendenteRef = useRef(false);
  const executarRef = useRef(null);
  const extraRef = useRef(null);

  useEffect(() => {
    if (!empresaId || !conversas?.length || !escopo) return;
    // Aba em segundo plano não recalcula: o retorno do foco dispara de novo.
    if (document.visibilityState === 'hidden') return;

    if (escopoRef.current !== escopo) {
      escopoRef.current = escopo;
      aoAtualizar({ naoVisualizadas: {}, pendentes: {} });
    }

    let cancelado = false;
    const porId = new Map(conversas.map(c => [c.id, c]));
    const ids = conversas.map(c => c.id).filter(Boolean);

    const executar = async () => {
      // Já existe uma rodada em andamento: agenda apenas uma extra ao final.
      if (rodandoRef.current) {
        pendenteRef.current = true;
        return;
      }
      if (cancelado) return;
      const versoesInicio = new Map(versoesLeitura.current);
      rodandoRef.current = true;
      try {
        const naoVisualizadas = {};
        const pendentes = {};

        for (let i = 0; i < ids.length && !cancelado; i += TAMANHO_LOTE) {
          let resposta;
          try {
            resposta = await base44.functions.invoke('contarNaoLidasBatePapo', {
              empresa_id: empresaId,
              conversa_ids: ids.slice(i, i + TAMANHO_LOTE),
            });
          } catch {
            continue; // um lote que falhou não apaga os alertas dos outros
          }
          const mapaVistas = resposta?.data?.nao_visualizadas;
          const mapaPendentes = resposta?.data?.pendente_resposta;
          if (mapaValido(mapaVistas)) {
            Object.entries(mapaVistas).forEach(([id, valor]) => {
              if (typeof valor === 'number' && Number.isFinite(valor)) {
                naoVisualizadas[id] = Math.max(0, valor);
              }
            });
          }
          if (mapaValido(mapaPendentes)) {
            Object.entries(mapaPendentes).forEach(([id, valor]) => {
              if (typeof valor === 'number' && Number.isFinite(valor)) {
                const conversa = porId.get(id);
                if (conversa) pendentes[id] = {
                  quantidade: Math.max(0, valor),
                  data: conversa.data_ultima_mensagem,
                  remetente: conversa.ultimo_remetente,
                };
              }
            });
          }
        }

        if (cancelado) return;

        aoAtualizar(prev => {
          const validos = new Set(ids);
          const anterior = prev || {};
          const anterioresVistas = anterior.naoVisualizadas || {};
          const anterioresPendentes = anterior.pendentes || {};
          const novoVistas = {};
          const novoPendentes = {};

          // Quem não veio nesta rodada mantém o valor anterior.
          validos.forEach(id => {
            if (anterioresVistas[id] !== undefined) novoVistas[id] = anterioresVistas[id];
            if (anterioresPendentes[id] !== undefined) novoPendentes[id] = anterioresPendentes[id];
          });
          Object.entries(naoVisualizadas).forEach(([id, valor]) => {
            if (validos.has(id) && versoesInicio.get(id) === versoesLeitura.current.get(id)) novoVistas[id] = valor;
          });
          Object.entries(pendentes).forEach(([id, valor]) => {
            if (validos.has(id) && versoesInicio.get(id) === versoesLeitura.current.get(id)) {
              novoPendentes[id] = { ...valor, respostaConfirmadaEm: anterioresPendentes[id]?.respostaConfirmadaEm };
            }
          });

          return { naoVisualizadas: novoVistas, pendentes: novoPendentes };
        });
      } finally {
        rodandoRef.current = false;
        if (pendenteRef.current) {
          pendenteRef.current = false;
          if (document.visibilityState !== 'hidden') {
            clearTimeout(extraRef.current);
            extraRef.current = setTimeout(() => executarRef.current?.(), ESPERA_EXTRA_MS);
          }
        }
      }
    };
    executarRef.current = executar;

    // Rodada em andamento com dados novos: apenas sinaliza (sem novo timer).
    if (rodandoRef.current) {
      pendenteRef.current = true;
      return () => { cancelado = true; };
    }

    const timer = setTimeout(() => { void executar(); }, ESPERA_MS);

    return () => { cancelado = true; clearTimeout(timer); };
  }, [empresaId, escopo, conversaIdsKey, revisaoLeitura, crmEmFoco, aoAtualizar]);

  useEffect(() => () => clearTimeout(extraRef.current), []);
}