export const MENUS_PADRAO_PARCEIRO = [
  'dashboard', 'consorcio:SimuladorEscolha', 'consorcio:HistoricoResultadoAssembleia',
  'consorcio:CartasContempladas', 'tarefas', 'agenda', 'financeiro:Adiantamentos',
  'financeiro:Saques', 'meu_financeiro',
];

// Diferencia uma seleção individual (inclusive vazia) dos cadastros antigos.
export const SELECAO_INDIVIDUAL = '__selecao_individual__';

export function permissoesEfetivas(perfil, salvas = []) {
  if (perfil === 'parceiro' && !salvas.includes(SELECAO_INDIVIDUAL)) {
    return [...new Set([...MENUS_PADRAO_PARCEIRO, ...salvas])];
  }
  return salvas;
}

export function menusPadraoDoPerfil(perfil) {
  return perfil === 'parceiro' ? [...MENUS_PADRAO_PARCEIRO] : null;
}
