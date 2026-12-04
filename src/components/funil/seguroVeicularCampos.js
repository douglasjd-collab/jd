// Regras compartilhadas do funil de proteção veicular.
export const PRODUTO_SEGURO = 'seguros_autos';
const PRODUTOS_SEGURO = ['seguros_autos', 'protecao_veicular'];

export const ehSeguroVeicular = (o) => PRODUTOS_SEGURO.includes(o?.produto);

export const CAMBIOS = [
  { value: 'manual', label: 'Manual' },
  { value: 'automatico', label: 'Automático' },
];

export const PORTAS = [
  { value: '2', label: '2 portas' },
  { value: '4', label: '4 portas' },
];

export const COMBUSTIVEIS = [
  { value: 'flex', label: 'Flex' },
  { value: 'gasolina', label: 'Gasolina' },
  { value: 'diesel', label: 'Diesel' },
  { value: 'hibrido', label: 'Híbrido' },
  { value: 'eletrico', label: 'Elétrico' },
];

export const TRACOES = [
  { value: '4x4', label: '4x4' },
  { value: '4x2', label: '4x2' },
];

// A tração só é exigida quando o combustível é diesel.
export const exigeTracao = (combustivel) => combustivel === 'diesel';

const rotulo = (lista, valor) => lista.find((i) => i.value === valor)?.label || '';

export const temPlaca = (o) => String(o?.seg_placa || '').trim().length > 0;

export function resumoVeiculoSeguro(o) {
  if (!o) return '';
  const descricao = [o.seg_marca, o.seg_modelo].filter(Boolean).join(' ');
  return [descricao, o.seg_ano_fabricacao ? String(o.seg_ano_fabricacao) : ''].filter(Boolean).join(' ');
}

export function detalhesVeiculoSeguro(o) {
  if (!o) return [];
  return [
    rotulo(CAMBIOS, o.seg_cambio),
    o.seg_portas ? `${o.seg_portas} portas` : '',
    rotulo(COMBUSTIVEIS, o.seg_combustivel),
    rotulo(TRACOES, o.seg_tracao),
  ].filter(Boolean);
}

// Com a placa informada, os demais dados do veículo deixam de ser exigidos.
export function pendenciasVeiculoSeguro(o) {
  if (!o) return [];
  if (temPlaca(o)) return [];
  const faltando = [];
  if (!String(o.seg_marca || '').trim()) faltando.push('marca');
  if (!String(o.seg_modelo || '').trim()) faltando.push('modelo');
  if (!Number(o.seg_ano_fabricacao)) faltando.push('ano de fabricação');
  if (!o.seg_cambio) faltando.push('câmbio');
  if (!o.seg_portas) faltando.push('portas');
  if (!o.seg_combustivel) faltando.push('combustível');
  if (exigeTracao(o.seg_combustivel) && !o.seg_tracao) faltando.push('tração');
  return faltando;
}

export function validarVeiculoSeguro(o) {
  const faltando = pendenciasVeiculoSeguro(o);
  if (!faltando.length) return null;
  return `Sem placa, informe ${faltando.join(', ')} para seguir com a proteção veicular.`;
}

// Dados que já vêm do cadastro do cliente e são usados na cotação.
export function dadosClienteSeguro(cliente) {
  if (!cliente) return { nome: '', telefone: '', email: '', endereco: '' };
  const logradouro = [cliente.res_tipo_logradouro, cliente.res_endereco].filter(Boolean).join(' ');
  const linha1 = [logradouro, cliente.res_numero].filter(Boolean).join(', ');
  const linha2 = [cliente.res_complemento, cliente.res_bairro].filter(Boolean).join(' - ');
  const cidade = [cliente.res_cidade, cliente.res_uf].filter(Boolean).join('/');
  return {
    nome: cliente.nome_completo || cliente.pj_razao_social || '',
    telefone: cliente.celular || cliente.pj_celular || cliente.telefone_fixo || cliente.pj_telefone_fixo || '',
    email: cliente.email || cliente.pj_email || '',
    endereco: [linha1, linha2, cidade, cliente.res_cep].filter(Boolean).join(' • '),
  };
}