// Menus liberados por padrão para cada perfil com acesso fixo.
// Para o parceiro apenas "Meu Financeiro" é liberado; as demais opções ficam bloqueadas.
export const MENUS_PADRAO_PARCEIRO = ['meu_financeiro'];

// Itens do menu Financeiro que podem ser liberados para parceiro e vendedor.
export const CHAVES_FINANCEIRO_LIBERAVEIS = ['financeiro:Adiantamentos', 'financeiro:Saques'];

export function menusPadraoDoPerfil(perfil) {
  return perfil === 'parceiro'
    ? [...MENUS_PADRAO_PARCEIRO, ...CHAVES_FINANCEIRO_LIBERAVEIS]
    : null;
}