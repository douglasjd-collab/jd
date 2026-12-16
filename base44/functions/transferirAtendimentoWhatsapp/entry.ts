import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarConversaAutorizada, carregarAcessoWhatsapp, nivelNaConexao } from '../../shared/acessoWhatsappShared.ts';

// ═══════════════════════════════════════════════════════════════════════════
// Transferência de atendimento entre colaboradores.
// Mantém a conversa ABERTA, na MESMA conexão e com todo o histórico.
// Registra autor, data, origem (conexão/responsável) e destino, concede acesso
// pontual ao destino e retira o acesso operacional do responsável anterior
// quando ele não tem permissão geral (todas) naquela conexão.
// ═══════════════════════════════════════════════════════════════════════════

const APP_URL = 'https://app.jdpromotora.com.br';

function normalizarTelefone(telefone: any): string {
  let numero = String(telefone || '').replace(/\D/g, '');
  if (!numero.startsWith('55') && numero.length >= 10 && numero.length <= 11) numero = '55' + numero;
  return numero;
}

function agoraBrasilia(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date());
}

// Mensagem que o novo responsável recebe no WhatsApp pessoal.
function montarAvisoTransferencia(conversa: any, destino: any, autorNome: string): string {
  const ultima = String(conversa.ultima_mensagem || '').trim().slice(0, 160);
  const linhas = [
    '🔔 *ATENDIMENTO TRANSFERIDO PARA VOCÊ*',
    '',
    `👤 Cliente: ${conversa.cliente_nome || 'Contato sem nome'}`,
    conversa.cliente_telefone ? `📱 Telefone: ${conversa.cliente_telefone}` : '',
    autorNome ? `🔁 Transferido por: ${autorNome}` : '',
    `🕒 ${agoraBrasilia()}`,
    ultima ? `💬 "${ultima}"` : '',
    '',
    `A conversa já está aguardando atendimento no CRM${destino?.nome ? `, ${destino.nome}` : ''}.`,
    `👉 Atender agora: ${APP_URL}/BatePapo?conversa_id=${conversa.id}`,
  ];
  return linhas.filter((l) => l !== '').join('\n');
}

function jsonArray(bruto: any): any[] {
  try {
    const arr = typeof bruto === 'string' ? JSON.parse(bruto || '[]') : (bruto || []);
    return Array.isArray(arr) ? arr : [];
  } catch (_) {
    return [];
  }
}

async function gravarTransferencia(db: any, conversa: any, campos: Record<string, any>) {
  const resposta = await db.ConversaWhatsapp.updateMany({
    id: conversa.id,
    empresa_id: conversa.empresa_id,
    connection_id: conversa.connection_id,
    transferencia_ativa_user_id: conversa.transferencia_ativa_user_id || { $in: [null, ''] },
    ...(conversa.updated_date ? { updated_date: conversa.updated_date } : {}),
  }, { $set: campos });
  return Number(resposta?.updated ?? resposta?.modified_count ?? resposta?.n ?? 0) === 1;
}

export default async function (req: Request): Promise<Response> {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const { conversa_id, colaborador_id, motivo, acao = 'transferir' } = body || {};
    if (!conversa_id || !['transferir', 'devolver'].includes(acao) ||
        (acao === 'transferir' && !colaborador_id)) {
      return Response.json({ error: 'Informe a conversa e o destino da transferência' }, { status: 400 });
    }

    const db = base44.asServiceRole.entities;
    const autorizado = await carregarConversaAutorizada({ base44, user, conversaId: conversa_id });
    if ('erro' in autorizado) return Response.json({ error: autorizado.erro }, { status: autorizado.status });
    const conversa = autorizado.conversa;

    if (acao === 'devolver') {
      if (!conversa.transferencia_ativa_user_id) {
        return Response.json({ error: 'A conversa não tem transferência ativa' }, { status: 409 });
      }
      const origem = conversa.transferencia_origem || {};
      const registro = {
        tipo: 'devolucao', autor_id: user.id, data: new Date().toISOString(),
        origem_connection_id: conversa.connection_id, destino_connection_id: conversa.connection_id,
        origem_responsavel_id: conversa.atendimento_transferido_para_id,
        destino_colaborador_id: origem.colaborador_id || null, destino_user_id: origem.user_id || null,
      };
      const dados = {
        responsavel_id: origem.colaborador_id || null,
        responsavel_nome: origem.nome || null,
        responsavel_user_id: origem.user_id || null,
        usuario_responsavel_id: origem.colaborador_id || null,
        usuario_responsavel_nome: origem.nome || null,
        usuario_responsavel_user_id: origem.user_id || null,
        responsavel_expira_em: null,
        atendimento_transferido_para_id: null,
        transferencia_ativa_user_id: '',
        transferencia_origem: null,
        acesso_pontual_user_ids_json: '[]',
        transferencias_json: JSON.stringify([...jsonArray(conversa.transferencias_json), registro].slice(-100)),
      };
      if (!await gravarTransferencia(db, conversa, dados)) {
        return Response.json({ error: 'O atendimento mudou. Atualize a conversa e tente novamente.' }, { status: 409 });
      }
      return Response.json({ success: true, conversa: { id: conversa.id, ...dados } });
    }

    if (!conversa.connection_id) {
      return Response.json({ error: 'Identifique a conexão de origem da conversa antes de transferir' }, { status: 409 });
    }

    const destino = await db.Colaborador.get(colaborador_id).catch((e: any) => (e.status === 404 ? null : Promise.reject(e)));
    if (!destino) return Response.json({ error: 'Colaborador não encontrado' }, { status: 404 });
    if (destino.empresa_id !== conversa.empresa_id) {
      return Response.json({ error: 'Colaborador de outra empresa' }, { status: 403 });
    }
    if (destino.status !== 'ativo') {
      return Response.json({ error: 'O colaborador está inativo' }, { status: 400 });
    }
    if (!destino.user_id || destino.user_id === 'pending') {
      return Response.json({ error: 'Colaborador sem usuário vinculado' }, { status: 400 });
    }

    // A conexão é a da conversa — nunca um seletor global.
    const acessoDestino = await carregarAcessoWhatsapp({ db, user: { id: destino.user_id }, empresaId: conversa.empresa_id });
    if (acessoDestino.erroLeitura) {
      return Response.json({ error: 'Não foi possível validar o acesso do colaborador ao WhatsApp' }, { status: 503 });
    }
    const nivelDestino = nivelNaConexao(acessoDestino, conversa.connection_id);

    if (nivelDestino === 'sem_acesso') {
      return Response.json({
        error: 'Habilite “Somente conversas transferidas” para este colaborador na conexão de origem.',
      }, { status: 403 });
    }
    const conexaoAdotada = conversa.connection_id;
    const conexao = await db.WhatsappConnection.get(conexaoAdotada).catch(() => null);
    if (!conexao?.is_active || conexao.empresa_id !== conversa.empresa_id || conexao.provider_type !== 'dapi') {
      return Response.json({ error: 'A conexão D-API de origem precisa estar ativa para transferir' }, { status: 409 });
    }
    if (conversa.transferencia_ativa_user_id === destino.user_id) {
      return Response.json({ success: true, conversa, nivel_destino: nivelDestino, conexao_destino: conexaoAdotada });
    }

    const autor = await db.Colaborador.filter({ user_id: user.id }, '-created_date', 5).catch(() => []);
    const autorColaborador = autor.find((c: any) => c.empresa_id === conversa.empresa_id) || null;

    const origem = conversa.transferencia_ativa_user_id && conversa.transferencia_origem
      ? conversa.transferencia_origem
      : {
          colaborador_id: autorColaborador?.id || user.id,
          user_id: user.id,
          nome: autorColaborador?.nome || user.full_name || '',
        };

    const registro = {
      autor_id: user.id,
      autor_nome: user.full_name || user.email || '',
      autor_colaborador_id: autorColaborador?.id || null,
      data: new Date().toISOString(),
      motivo: String(motivo || '').slice(0, 300),
      origem_connection_id: conversa.connection_id || null,
      origem_responsavel_id: conversa.responsavel_id || null,
      origem_responsavel_nome: conversa.responsavel_nome || null,
      destino_colaborador_id: destino.id,
      destino_user_id: destino.user_id,
      destino_nome: destino.nome || '',
      destino_connection_id: conexaoAdotada,
    };
    const historico = jsonArray(conversa.transferencias_json);
    historico.push(registro);

    const dadosTransferencia = {
      ia_atendendo: false,
      responsavel_id: destino.id,
      responsavel_nome: destino.nome || '',
      responsavel_user_id: destino.user_id,
      // O dono da conversa acompanha a transferência: sem isso o responsável
      // anterior manteria acesso pela posse (usado na autorização e na RLS).
      usuario_responsavel_id: destino.id,
      usuario_responsavel_nome: destino.nome || '',
      usuario_responsavel_user_id: destino.user_id,
      responsavel_expira_em: null,
      atendimento_transferido_para_id: destino.id,
      status: 'ativa',
      instancia: conexao.session_id,
      provider: 'dapi',
      tipo_conexao: 'dapi',
      canal_origem: 'dapi',
      locked_provider: true,
      acesso_pontual_user_ids_json: JSON.stringify([String(destino.user_id)]),
      transferencia_ativa_user_id: destino.user_id,
      transferencia_origem: origem,
      transferencias_json: JSON.stringify(historico.slice(-100)),
    };

    if (!await gravarTransferencia(db, conversa, dadosTransferencia)) {
      return Response.json({ error: 'O atendimento mudou. Atualize a conversa e tente novamente.' }, { status: 409 });
    }

    // Aviso imediato ao novo responsável: registro para o popup do CRM e
    // mensagem no WhatsApp pessoal dele. Falha de aviso nunca desfaz a
    // transferência — a conversa já está com o destino.
    let aviso: any = null;
    if (destino.user_id !== user.id) {
      try {
        aviso = await db.AvisoTransferenciaAtendimento.create({
          empresa_id: conversa.empresa_id,
          conversa_id: conversa.id,
          connection_id: conexaoAdotada,
          destino_user_id: destino.user_id,
          destino_colaborador_id: destino.id,
          destino_nome: destino.nome || '',
          cliente_nome: conversa.cliente_nome || '',
          cliente_telefone: conversa.cliente_telefone || '',
          ultima_mensagem: String(conversa.ultima_mensagem || '').slice(0, 200),
          transferido_por_id: user.id,
          transferido_por_nome: registro.autor_nome,
          status: 'pendente',
        });
      } catch (e: any) {
        console.error('Aviso de transferência não registrado:', e?.message || e);
      }

      const telefone = normalizarTelefone(destino.telefone);
      if (aviso && telefone) {
        try {
          const envio: any = await base44.asServiceRole.functions.invoke('whatsappService', {
            connectionId: conexaoAdotada,
            action: 'sendText',
            phoneNumber: telefone,
            text: montarAvisoTransferencia(conversa, destino, registro.autor_nome),
          });
          if (envio?.data?.success === false) throw new Error(envio?.data?.error || 'Envio recusado pelo servidor');
          if (envio?.data?.data?.success === false) throw new Error(envio?.data?.data?.error || 'Envio recusado pelo provedor');
          await db.AvisoTransferenciaAtendimento.update(aviso.id, {
            whatsapp_enviado_em: new Date().toISOString(),
          }).catch(() => {});
        } catch (e: any) {
          await db.AvisoTransferenciaAtendimento.update(aviso.id, {
            whatsapp_erro: String(e?.message || e).slice(0, 300),
          }).catch(() => {});
        }
      }
    }

    return Response.json({
      success: true,
      aviso_id: aviso?.id || null,
      conversa: { ...dadosTransferencia, id: conversa.id, status: dadosTransferencia.status },
      responsavel_anterior: conversa.responsavel_nome || null,
      conexao_preservada: conversa.connection_id || null,
      conexao_destino: conexaoAdotada,
      nivel_destino: nivelDestino,
    });
  } catch (error: any) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}