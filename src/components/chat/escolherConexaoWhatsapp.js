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

// Canal D-API autorizado do usuário — é por ele que o CRM inicia conversas.
export function conexaoDapiPadrao(conexoes) {
  return (conexoes || []).find((c) => c.provider_type === 'dapi') || null;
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