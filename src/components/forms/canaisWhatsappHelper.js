// Regras de exibição e gravação dos canais de WhatsApp liberados para um usuário.
//
// O padrão depende do perfil: colaboradores, colaboradores/vendedores e
// administradores já entram com todos os canais liberados; vendedores e
// parceiros entram com todos DESMARCADOS (sem acesso) e só recebem os canais
// que forem marcados explicitamente.
//
// Quando existe pelo menos um registro de permissão, cada canal passa a precisar
// de um registro explícito — um canal sem registro é tratado como bloqueado.

export const PERFIS_COM_ACESSO_PADRAO = [
  'colaborador',
  'colaborador_vendedor',
  'admin',
  'gerente',
  'master',
  'super_admin',
];

export const perfilTemAcessoPadrao = (perfil) => PERFIS_COM_ACESSO_PADRAO.includes(String(perfil || ''));

export const nivelEfetivo = (mapa, conexaoId, liberadoPorPadrao) =>
  mapa?.[conexaoId] || (liberadoPorPadrao ? 'todas' : 'sem_acesso');

export function montarPlano({ conexoes = [], mapa = {}, alvoId, novoNivel, liberadoPorPadrao = true }) {
  const semRegistros = Object.keys(mapa || {}).length === 0;
  const padraoLiberado = semRegistros && liberadoPorPadrao;
  const desejado = {};

  conexoes.forEach((c) => {
    const atual = nivelEfetivo(mapa, c.id, padraoLiberado);
    if (c.id !== alvoId) {
      desejado[c.id] = atual;
      return;
    }
    desejado[c.id] = novoNivel;
  });

  // Sem nenhum registro, grava todos os canais de uma vez: é o que transforma o
  // padrão em permissão explícita (canal sem registro passa a valer como bloqueado).
  const plano = conexoes
    .filter((c) => (semRegistros ? true : desejado[c.id] !== nivelEfetivo(mapa, c.id, false)))
    .map((c) => ({ connection_id: c.id, nivel_acesso: desejado[c.id] }));

  return { desejado, plano };
}

export const NIVEIS_WHATSAPP = {
  sem_acesso: 'Bloqueado',
  transferidas: 'Acesso parcial',
  atribuidas: 'Somente atribuídas',
  todas: 'Todas as conversas',
};

export const rotuloNivel = (nivel) => NIVEIS_WHATSAPP[nivel] || NIVEIS_WHATSAPP.sem_acesso;