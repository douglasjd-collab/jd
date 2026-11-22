import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import {
  agenteHeitor, configPadrao, parse, salvarConfigDistribuicao, vendedoresComCarga, distribuirPendentes,
} from '../../shared/distribuicaoLeadsShared.ts';

// Configuração da distribuição automática de leads do Heitor.
// Nenhuma ação envia mensagens: apenas define quem recebe cada novo contato.
const ADM = ['master', 'super_admin', 'admin'];
const fail = (m: string, s = 400) => Response.json({ error: m }, { status: s });
const texto = (v: unknown, n = 200) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

Deno.serve(async (req) => {
  try {
    const api = createClientFromRequest(req);
    const me = await api.auth.me();
    if (!me) return fail('Entre no CRM para continuar.', 401);
    const db = api.asServiceRole.entities;
    const body = await req.json().catch(() => ({}));

    const members = await db.Colaborador.filter({ user_id: me.id, status: 'ativo' }, '-created_date', 100);
    const global = ['master', 'super_admin'].includes(me.perfil) || ['master', 'super_admin'].includes(me.role) ||
      (members || []).some((m: any) => ['master', 'super_admin'].includes(m.perfil));
    const permitidos = (members || []).filter((m: any) => ADM.includes(m.perfil) && m.empresa_id);
    if (!global && !permitidos.length) return fail('Acesso exclusivo de administradores.', 403);

    const solicitada = texto(body.empresa_id, 100);
    const empresa = solicitada || permitidos.find((m: any) => m.empresa_id === me.empresa_id)?.empresa_id || permitidos[0]?.empresa_id;
    if (!empresa) return fail('Selecione uma empresa.', 403);
    if (!global && !permitidos.some((m: any) => m.empresa_id === empresa)) return fail('Empresa não autorizada.', 403);

    const acao = texto(body.acao, 40) || 'obter';

    if (acao === 'obter') {
      const agente = await agenteHeitor(db, empresa);
      const config = configPadrao(agente);
      const [conexoes, vendedores, conversas] = await Promise.all([
        db.WhatsappConnection.filter({ empresa_id: empresa }, '-created_date', 100).catch(() => []),
        vendedoresComCarga(db, empresa, config),
        db.ConversaWhatsapp.filter({ empresa_id: empresa, status: 'ativa' }, '-data_ultima_mensagem', 500).catch(() => []),
      ]);
      const semResponsavel = (conversas || []).filter((c: any) =>
        !c.responsavel_id && !c.is_group && !String(c.whatsapp_id || '').includes('@g.us') &&
        (!config.connection_ids.length || config.connection_ids.includes(c.connection_id))).length;
      return Response.json({
        empresa_id: empresa,
        agente: agente ? {
          id: agente.id,
          nome: parse(agente).nome_atendimento || agente.titulo,
          papel: parse(agente).papel || '',
          ativo: parse(agente).ativo === true,
        } : null,
        config,
        conexoes: (conexoes || []).filter((c: any) => c.is_active !== false)
          .map((c: any) => ({ id: c.id, nome: c.nome || c.session_id || 'Conexão', telefone: c.phone_number || '', status: c.status || '' })),
        vendedores,
        sem_responsavel: semResponsavel,
      });
    }

    if (acao === 'salvar') {
      const agente = await agenteHeitor(db, empresa);
      if (!agente) return fail('Cadastre o agente Heitor (Follow-up) nesta empresa antes de ativar a distribuição.');
      const conexoes = await db.WhatsappConnection.filter({ empresa_id: empresa }, '-created_date', 100).catch(() => []);
      const idsConexoes = new Set((conexoes || []).map((c: any) => c.id));
      const connection_ids = (Array.isArray(body.connection_ids) ? body.connection_ids : []).filter((id: string) => idsConexoes.has(id));
      const colaboradores = await db.Colaborador.filter({ empresa_id: empresa, status: 'ativo' }, 'nome', 500).catch(() => []);
      const idsColaboradores = new Set((colaboradores || []).map((c: any) => c.id));
      const colaborador_ids = (Array.isArray(body.colaborador_ids) ? body.colaborador_ids : []).filter((id: string) => idsColaboradores.has(id));
      const config = {
        ativo: body.ativo === true,
        connection_ids,
        criterio: body.criterio === 'rodizio' ? 'rodizio' : 'balanceado',
        limite_leads: Math.min(999, Math.max(0, Math.round(Number(body.limite_leads) || 0))),
        colaborador_ids,
      };
      await salvarConfigDistribuicao(db, agente, config, me.full_name || me.email || '');
      return Response.json({ success: true, config: configPadrao(await agenteHeitor(db, empresa)) });
    }

    if (acao === 'distribuir_pendentes') {
      const agente = await agenteHeitor(db, empresa);
      if (!agente) return fail('Cadastre o agente Heitor (Follow-up) nesta empresa antes de distribuir leads.');
      const resultado = await distribuirPendentes(db, empresa);
      return Response.json(resultado);
    }

    return fail('Ação inválida.');
  } catch (e) {
    console.error('distribuirLeads:', e);
    return Response.json({ error: 'Não foi possível concluir a distribuição agora.' }, { status: 500 });
  }
});