import { base44 } from '@/api/base44Client';

// Nível de acesso do usuário por conexão de WhatsApp — é o mesmo mapa que a RLS
// de conversas/mensagens e o backend consultam (User.whatsapp_permissoes_json).
function mapaPermissoes(user) {
  try {
    const bruto = user?.whatsapp_permissoes_json ?? user?.data?.whatsapp_permissoes_json ?? '{}';
    const obj = typeof bruto === 'string' ? JSON.parse(bruto || '{}') : bruto;
    return obj && typeof obj === 'object' ? obj : {};
  } catch (_) {
    return {};
  }
}

export async function conexoesDapiAtivas(empresaId) {
  if (!empresaId) return [];
  const resp = await base44.entities.WhatsappConnection.filter(
    { empresa_id: empresaId, provider_type: 'dapi', is_active: true },
    '-created_date',
    100
  );
  const lista = Array.isArray(resp) ? resp : (resp?.items || []);
  return lista.filter((c) => c?.id);
}

// Sem nenhuma permissão gravada vale o comportamento anterior (qualquer
// conexão); com permissões gravadas só entram as conexões liberadas para o
// usuário — 'todas' primeiro, depois 'atribuidas'.
export function conexaoPermitida(conexoes, user) {
  const lista = conexoes || [];
  const mapa = mapaPermissoes(user);
  if (!Object.keys(mapa).length) return lista[0] || null;
  const nivel = (c) => mapa[c.id] || 'sem_acesso';
  return lista.find((c) => nivel(c) === 'todas')
    || lista.find((c) => nivel(c) === 'atribuidas')
    || null;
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