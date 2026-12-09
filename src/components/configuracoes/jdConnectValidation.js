// Local preflight for the approved JD Connect exchange format. No network or writes.
const text = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 250;
const positive = v => typeof v === 'number' && Number.isFinite(v) && v > 0;
const key = fields => JSON.stringify(fields.map(v => typeof v === 'string' ? v.trim() : v));
export const jdConnectSettings = Object.freeze({ sales: true, plans: true, clients: true, notifications: true, intervalMinutes: 30 });
export const jdConnectExample = { version: 1, plans: [{ produto_id: '101', permite_reserva: 'N', grupo: '000001', nome_bem: 'EXEMPLO FICTÍCIO', valor_bem: 50000, prazo_meses: 60, parcela: 950, plano: 'EXEMPLO', tipo_venda: 'LINEAR' }], sales: [], clients: [] };
export function validateJDConnect(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || data.version !== 1) throw new Error('Formato inválido. Utilize o modelo JD Connect versão 1.');
  const errors = [], counts = {}, seen = {};
  const specs = {
    plans: [r => text(r.produto_id) && ['S','N'].includes(r.permite_reserva) && text(r.grupo) && text(r.nome_bem) && positive(r.valor_bem) && Number.isInteger(r.prazo_meses) && r.prazo_meses > 0 && positive(r.parcela) && text(r.plano) && text(r.tipo_venda), r => key([r.produto_id,r.permite_reserva,r.grupo,r.nome_bem,r.valor_bem,r.prazo_meses,r.plano,r.tipo_venda])],
    sales: [r => text(r.external_id) && text(r.client_external_id), r => r.external_id.trim()],
    clients: [r => text(r.external_id) && text(r.nome), r => r.external_id.trim()]
  };
  for (const [name,[valid,identify]] of Object.entries(specs)) {
    const rows = data[name];
    if (!Array.isArray(rows) || rows.length > 10000) throw new Error('Cada seção deve ser uma lista de até 10.000 registros.');
    seen[name] = new Set(); let ok = 0;
    rows.forEach((r,i) => {
      const prefix = name + ' · linha ' + (i+1);
      if (!r || typeof r !== 'object' || Array.isArray(r) || !valid(r)) { errors.push(prefix + ': campos obrigatórios inválidos.'); return; }
      const id = identify(r);
      if (seen[name].has(id)) { errors.push(prefix + ': identificação duplicada no arquivo.'); return; }
      seen[name].add(id); ok++;
    });
    counts[name] = { total: rows.length, valid: ok };
  }
  data.sales.forEach((r,i) => {
    if (r && text(r.client_external_id) && !seen.clients.has(r.client_external_id.trim())) errors.push('sales · linha ' + (i+1) + ': cliente não consta neste lote.');
  });
  if (!Object.values(counts).some(c => c.total)) errors.push('O lote está vazio.');
  return { counts, errors, valid: errors.length === 0 };
}
