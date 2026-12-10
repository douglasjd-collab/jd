// Contagem dos alertas de mensagem não respondida por conversa.
//
// Regras que este hook garante:
// - Cada rodada ATUALIZA as conversas que voltaram da API; nunca substitui o
//   mapa inteiro. Resposta sem `por_conversa` (falha de leitura/permissão) e
//   conversas marcadas como `incompletos` (janela de mensagens truncada)
//   preservam a contagem anterior em vez de virar zero.
// - O mapa só é limpo quando muda o escopo (empresa, usuário ou permissões),
//   para nenhum número de outro escopo sobreviver na tela.
// - Nada de polling novo: a rodada é disparada pelos mesmos eventos de antes
//   (lista de conversas, revisão de leitura e foco do CRM).

import { useEffect, useMemo, useRef } from 'react';
import { base44 } from '@/api/base44Client';

const TAMANHO_LOTE = 500;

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
      aoAtualizar({});
    }

    let cancelado = false;
    const ids = conversas.map(c => c.id).filter(Boolean);
    const timer = setTimeout(async () => {
      const recebidos = {};
      const incompletos = new Set();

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
        const mapa = resposta?.data?.por_conversa;
        // Falha de leitura volta sem `por_conversa`: não pode ser lida como zero.
        if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) continue;
        Object.entries(mapa).forEach(([id, valor]) => {
          if (typeof valor === 'number' && Number.isFinite(valor)) {
            recebidos[id] = Math.max(0, valor);
          }
        });
        (resposta?.data?.incompletos || []).forEach(id => incompletos.add(id));
      }

      if (cancelado) return;

      aoAtualizar(prev => {
        const validos = new Set(ids);
        const novo = {};
        // Quem não veio nesta rodada mantém a contagem anterior.
        validos.forEach(id => {
          if (prev[id] !== undefined) novo[id] = prev[id];
        });
        Object.entries(recebidos).forEach(([id, valor]) => {
          if (validos.has(id) && !incompletos.has(id)) novo[id] = valor;
        });
        return novo;
      });
    }, 350);

    return () => { cancelado = true; clearTimeout(timer); };
  }, [empresaId, escopo, conversaIdsKey, revisaoLeitura, crmEmFoco, aoAtualizar]);
}