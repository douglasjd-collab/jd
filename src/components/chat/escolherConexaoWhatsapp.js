import { base44 } from '@/api/base44Client';

// Canais que o usuário logado pode atender. A consulta vai pela função de
// permissões (service role), que enxerga todas as conexões da empresa — a
// leitura direta da entidade é bloqueada para quem não é administrador.
export async function conexoesAutorizadas(empresaId) {
  if (!empresaId) return [];
  const { data } = await base44.functions.invoke('permissoesWhatsapp', {
    modo: 'minhas',
    empresa_id: empresaId,
  });
  const lista = data?.conexoes || [];
  return lista
    .filter((c) => c?.id && c.provider_type !== 'evolution')
    .map((c) => ({ ...c, is_active: true }));
}

// Canal D-API padrão do usuário — é por ele que o CRM inicia conversas novas.
// Prioriza o canal marcado como responsável padrão do colaborador.
export function conexaoDapiPadrao(conexoes) {
  const dapi = (conexoes || []).filter((c) => c.provider_type === 'dapi');
  return dapi.find((c) => c.responsavel_padrao) || dapi[0] || null;
}

// Conexão da própria conversa: o connection_id gravado manda; sem ele, casamos
// pela instância (session_id) que o webhook também registra. Uma conversa já
// vinculada NUNCA é movida para outro canal automaticamente.
export function conexaoDaConversa(conexoes, conversa) {
  const lista = conexoes || [];
  if (!conversa) return null;
  if (conversa.connection_id) {
    const porId = lista.find((c) => c.id === conversa.connection_id);
    if (porId) return porId;
  }
  if (conversa.instancia) {
    return lista.find((c) => c.session_id && c.session_id === conversa.instancia) || null;
  }
  return null;
}

export function dadosCanalDaConexao(conexao) {
  if (!conexao) return { tipo_conexao: 'empresa' };
  return {
    tipo_conexao: 'dapi',
    canal_origem: 'dapi',
    provider: 'dapi',
    instancia: conexao.session_id || 'D-API',
    connection_id: conexao.id,
    locked_provider: true,
  };
}