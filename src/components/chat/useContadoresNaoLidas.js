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
// - Nada de polling novo: a rodada é disparada pelos mesmos eventos de antes
//   (lista de conversas, revisão de leitura e foco do CRM).

import { useEffect, useMemo, useRef } from 'react';
import { base44 } from '@/api/base44Client';

const TAMANHO_LOTE = 500;

const mapaValido = (mapa) => mapa && typeof mapa === 'object' && !Array.isArray(mapa);

export function useContadoresNaoLidas({
  empresaId,
  user,
  conversas,
  conversaIdsKey,
  revisaoLeitura,
  crmEmFoco,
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

  useEffect(() => {
    if (!empresaId || !conversas?.length || !escopo) return;

    if (escopoRef.current !== escopo) {
      escopoRef.current = escopo;
      aoAtualizar({ naoVisualizadas: {}, pendentes: {} });
    }

    let cancelado = false;
    const ids = conversas.map(c => c.id).filter(Boolean);
    const timer = setTimeout(async () => {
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
              pendentes[id] = Math.max(0, valor);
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
          if (validos.has(id)) novoVistas[id] = valor;
        });
        Object.entries(pendentes).forEach(([id, valor]) => {
          if (validos.has(id)) novoPendentes[id] = valor;
        });

        return { naoVisualizadas: novoVistas, pendentes: novoPendentes };
      });
    }, 350);

    return () => { cancelado = true; clearTimeout(timer); };
  }, [empresaId, escopo, conversaIdsKey, revisaoLeitura, crmEmFoco, aoAtualizar]);
}