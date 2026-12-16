import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';

const fontes = [
  'Cliente', 'Venda', 'VendaBase', 'VendaConsorcio', 'VendaFinanciamento',
  'VendaConsignado', 'VendaEmprestimoPessoal', 'PropostaSeguro',
  'FinanciamentoVeiculo', 'Proposta', 'Oportunidade',
];

export function podeReusarFicha(user, empresaId, connectionId) {
  if (!user?.id || !empresaId || !connectionId) return false;
  if (['master', 'super_admin'].includes(user.perfil)) return true;
  if (user.empresa_id !== empresaId) return false;
  try {
    const mapa = JSON.parse(user.whatsapp_permissoes_json || '{}');
    return mapa[connectionId] === 'todas';
  } catch (_) {
    return false;
  }
}

export default function useAtualizacaoFichaLead(empresaId, userId) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!empresaId || !userId) return;
    const cadastro = ['ficha-lead-bate-papo', userId, empresaId];
    const produtos = ['produtos-lead-bate-papo', userId, empresaId];

    function atualizar(entidade, evento) {
      const atual = evento.data || {};
      const anterior = evento.old_data || {};
      if (atual.empresa_id && atual.empresa_id !== empresaId &&
          anterior.empresa_id !== empresaId) return;

      const id = evento.id || atual.id || anterior.id;
      const origens = [id && entidade + ':' + id,
        atual.venda_base_id && 'VendaBase:' + atual.venda_base_id,
        anterior.venda_base_id && 'VendaBase:' + anterior.venda_base_id].filter(Boolean);
      const clientes = new Set([atual.cliente_id, anterior.cliente_id, entidade === 'Cliente' && id].filter(Boolean));

      if (entidade === 'Cliente' && clientes.size) {
        queryClient.invalidateQueries({
          queryKey: cadastro,
          predicate: query => clientes.has(query.state.data?.cliente?.id) ||
            query.state.data?.candidatos?.some(c => clientes.has(c.id)),
        });
      }
      if (clientes.size || origens.length) {
        queryClient.invalidateQueries({
          queryKey: produtos,
          predicate: query => clientes.has(query.queryKey[4]) ||
            origens.some(origem => query.state.data?.origens?.includes(origem)),
        });
      }
    }

    const cancelar = fontes.map(entidade =>
      base44.entities[entidade].subscribe(evento => atualizar(entidade, evento))
    );
    cancelar.push(base44.entities.PermissaoWhatsappColaborador.subscribe(evento => {
      if (evento.type !== 'delete' && evento.data?.colaborador_user_id !== userId) return;
      queryClient.resetQueries({ queryKey: cadastro });
      queryClient.resetQueries({ queryKey: produtos });
    }));
    return () => cancelar.forEach(fechar => fechar());
  }, [empresaId, userId, queryClient]);
}

