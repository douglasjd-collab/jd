import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';

const tabelas = new Set(['Cliente', 'Venda', 'VendaBase', 'VendaConsorcio', 'VendaFinanciamento', 'VendaConsignado',
  'VendaEmprestimoPessoal', 'PropostaSeguro', 'FinanciamentoVeiculo', 'Proposta', 'Oportunidade']);

export default async function (req: Request) {
  const base44 = createClientFromRequest(req);
  const user = await base44.auth.me().catch(() => null);
  if (!user) return Response.json({ error: 'Sessão inválida' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ error: 'Sem permissão' }, { status: 403 });

  const { entidade, registro_id, cliente_id, cliente_anterior_id, venda_base_id, venda_base_anterior_id, tipo_evento } = await req.json();
  if (!tabelas.has(entidade) || !registro_id) return Response.json({ error: 'Evento inválido' }, { status: 400 });
  const db = base44.asServiceRole.entities;
  const clientes = new Set([cliente_id, cliente_anterior_id].filter(Boolean));
  const vendas = [venda_base_id, venda_base_anterior_id].filter(Boolean);
  const origens = [entidade + ':' + registro_id, ...vendas.map(id => 'VendaBase:' + id)];
  if (entidade === 'Cliente') clientes.add(registro_id);
  if (vendas.length) {
    const pais = await db.VendaBase.filter({ id: { $in: vendas } }, 'id', 2);
    pais.forEach(v => { if (v.cliente_id) clientes.add(v.cliente_id); });
  }
  if (entidade !== 'Cliente' && !clientes.size && tipo_evento !== 'delete' && !vendas.length) {
    const [registro] = await db[entidade].filter({ id: registro_id }, 'id', 1);
    if (registro?.cliente_id) clientes.add(registro.cliente_id);
    else if (registro?.empresa_id && registro?.cliente_cpf) {
      const cpf = String(registro.cliente_cpf).replace(/\D/g, '');
      if (cpf.length === 11) {
        const formatado = cpf.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
        const cadastros = await db.Cliente.filter({
          empresa_id: registro.empresa_id, cpf: { $in: [cpf, formatado] },
        }, 'id', 20);
        cadastros.forEach(c => clientes.add(c.id));
      }
    }
  }
  const candidatos: any[] = [{ origens: { $in: origens } }];
  if (clientes.size) candidatos.push({ cliente_id: { $in: [...clientes] } });
  await db.ResumoProdutosLead.updateMany({ $or: candidatos }, {
    $set: { revisao: crypto.randomUUID() },
    $unset: { carregado_em: '' },
  });
  return Response.json({ success: true });
}

