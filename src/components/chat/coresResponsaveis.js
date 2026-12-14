export const COR_PADRAO_RESPONSAVEL = '#15803d';

export function estiloCorResponsavel(cor) {
  if (!/^#[0-9a-f]{6}$/i.test(cor || '')) return undefined;

  const canais = cor.slice(1).match(/../g).map(canal => Number.parseInt(canal, 16));
  const texto = canais.map(canal => Math.round(canal * 0.42));
  const fundo = canais.map(canal => Math.round(255 * 0.84 + canal * 0.16));
  return { color: `rgb(${texto.join(', ')})`, backgroundColor: `rgb(${fundo.join(', ')})` };
}
