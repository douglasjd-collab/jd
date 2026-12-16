import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarConversaAutorizada } from '../../shared/acessoWhatsappShared.ts';

// ═══════════════════════════════════════════════════════════════════════════
// Avisos de atendimento transferido para o usuário logado.
// acao: 'listar'    → avisos ainda pendentes (popup do CRM)
// acao: 'responder' → registra Atender agora / Atender depois
// A conversa continua aberta e aguardando atendimento em qualquer das opções.
// ═══════════════════════════════════════════════════════════════════════════

const RESPOSTAS: Record<string, string> = {
  atender_agora: 'atendido',
  atender_depois: 'depois',
};

export default async function (req: Request): Promise<Response> {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const db = base44.asServiceRole.entities;
    const body = await req.json().catch(() => ({}));
    const acao = body?.acao || 'listar';

    if (acao === 'responder') {
      const status = RESPOSTAS[body?.resposta];
      if (!body?.aviso_id || !status) {
        return Response.json({ error: 'aviso_id e resposta são obrigatórios' }, { status: 400 });
      }
      const aviso = await db.AvisoTransferenciaAtendimento.get(body.aviso_id)
        .catch((e: any) => (e.status === 404 ? null : Promise.reject(e)));
      if (!aviso) return Response.json({ error: 'Aviso não encontrado' }, { status: 404 });
      if (aviso.destino_user_id !== user.id) {
        return Response.json({ error: 'Aviso de outro usuário' }, { status: 403 });
      }
      const acesso = await carregarConversaAutorizada({ base44, user, conversaId: aviso.conversa_id });
      if ('erro' in acesso || (acesso.conversa.transferencia_ativa_user_id &&
          acesso.conversa.transferencia_ativa_user_id !== user.id)) {
        return Response.json({ error: 'Este atendimento foi devolvido ou repassado' }, { status: 403 });
      }
      if (aviso.status === 'pendente') {
        await db.AvisoTransferenciaAtendimento.update(aviso.id, {
          status,
          respondido_em: new Date().toISOString(),
        });
      }
      return Response.json({ success: true, conversa_id: aviso.conversa_id, status });
    }

    const pendentes = await db.AvisoTransferenciaAtendimento.filter(
      { destino_user_id: user.id, status: 'pendente' }, 'created_date', 20);

    const autorizados = await Promise.all(pendentes.map(async (aviso: any) => {
      const acesso = await carregarConversaAutorizada({ base44, user, conversaId: aviso.conversa_id });
      if ('erro' in acesso) return null;
      const atual = acesso.conversa;
      return (atual.transferencia_ativa_user_id
        ? atual.transferencia_ativa_user_id === user.id
        : atual.atendimento_transferido_para_id === aviso.destino_colaborador_id) ? aviso : null;
    }));
    return Response.json({
      avisos: autorizados.filter(Boolean).map((a: any) => ({
        id: a.id,
        conversa_id: a.conversa_id,
        cliente_nome: a.cliente_nome || '',
        cliente_telefone: a.cliente_telefone || '',
        ultima_mensagem: a.ultima_mensagem || '',
        transferido_por_nome: a.transferido_por_nome || '',
        criado_em: a.created_date || null,
      })),
    });
  } catch (error: any) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}