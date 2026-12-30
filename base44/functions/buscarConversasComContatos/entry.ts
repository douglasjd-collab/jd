import { createClientFromRequest } from 'npm:@base44/sdk@0.8.23';
import { carregarAcessoWhatsapp, podeAcessarConversa } from '../../shared/acessoWhatsappShared.ts';

Deno.serve(async (req) => {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();

    if (!user) {
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await req.json();
    const empresaId = body.empresa_id;
    const limit = Math.min(Math.max(Number(body.limit) || 200, 50), 10000);

    if (!empresaId) {
      return Response.json({ error: 'empresa_id required' }, { status: 400 });
    }

    // Empresa: usuário comum só lista a própria empresa.
    const isGlobal = ['super_admin', 'master'].includes(user.perfil || '');
    const empresaUsuario = user.empresa_id || user.data?.empresa_id || null;
    if (!isGlobal && empresaUsuario && empresaUsuario !== empresaId) {
      return Response.json({ error: 'Sem permissão para esta empresa' }, { status: 403 });
    }

    // Autorização por colaborador/conexão antes de qualquer busca ou resposta.
    // Falha fechada: sem permissões validadas, nada é devolvido.
    let acesso;
    try {
      acesso = await carregarAcessoWhatsapp({
        db: base44.asServiceRole.entities,
        user,
        empresaId,
      });
    } catch (e) {
      console.error('Falha ao validar permissões do WhatsApp:', e?.message || e);
      return Response.json({ error: 'Não foi possível validar as permissões' }, { status: 403 });
    }
    if (acesso.erroLeitura) {
      return Response.json({ error: 'Não foi possível validar as permissões' }, { status: 403 });
    }

    // Leitura com service role: usuário restrito precisa varrer a empresa para
    // depois manter só o que ele pode ver (nunca ampliar o limite do resultado).
    const limiteBusca = acesso.irrestrito ? limit : 10000;

    const entidade = base44.asServiceRole.entities.ConversaWhatsapp;
    const [recentes, transferidas] = await Promise.all([
      entidade.filter({ empresa_id: empresaId }, '-data_ultima_mensagem', limiteBusca),
      entidade.filter({
        empresa_id: empresaId,
        atendimento_transferido_para_id: { $exists: true, $nin: [null, ''] },
      }, '-data_ultima_mensagem', 10000),
    ]);
    const conversas = [...new Map([...recentes, ...transferidas].map(c => [c.id, c])).values()];

    // Somente conversas autorizadas seguem para deduplicação, contatos e resposta.
    const visiveis = acesso.irrestrito
      ? conversas
      : conversas.filter(c => podeAcessarConversa(acesso, c));

    // Filtrar grupos bloqueados
    const conversasValidas = visiveis.filter(c => {
      // Se é grupo e está bloqueado, descartar
      const isGrupo = (c.cliente_telefone || '').includes('@g.us') ||
                      (c.whatsapp_id || '').includes('@g.us') ||
                      (c.cliente_telefone || '').includes('@broadcast') ||
                      (c.whatsapp_id || '').includes('@broadcast');
      if (isGrupo && (c.bloqueado === true || c.bloqueado === 'true')) {
        return false;
      }
      return true;
    });

    // Buscar somente os contatos relacionados ao lote atual de conversas.
    // Evita baixar toda a base de contatos a cada atualização do Bate-papo.
    const telefonesDoLote = Array.from(new Set(
      visiveis.flatMap(c => {
        const tel = String(c.cliente_telefone || '').replace(/\D/g, '');
        if (!tel) return [];
        const lista = [tel];
        if (tel.startsWith('55') && tel.length === 13) lista.push(tel.slice(0, 4) + tel.slice(5));
        if (tel.startsWith('55') && tel.length === 12) lista.push(tel.slice(0, 4) + '9' + tel.slice(4));
        return lista;
      })
    ));
    const contatos = telefonesDoLote.length
      ? await base44.asServiceRole.entities.ContatoWhatsapp.filter(
          { empresa_id: empresaId, telefone: { $in: telefonesDoLote } },
          '-created_date',
          Math.min(Math.max(telefonesDoLote.length * 2, 100), 4000)
        )
      : [];

    // Criar mapa de telefone -> contato para lookup O(1)
    // Indexar por múltiplas variações para maximizar match
    const contatoMap = {};
    const variantes = (tel) => {
      if (!tel) return [];
      const t = tel.replace(/\D/g, '');
      const vs = [t];
      if (t.startsWith('55') && t.length === 13) vs.push(t.slice(0, 4) + t.slice(5)); // sem 9
      if (t.startsWith('55') && t.length === 12) vs.push(t.slice(0, 4) + '9' + t.slice(4)); // com 9
      return vs;
    };
    for (const c of contatos) {
      if (c.telefone) {
        for (const v of variantes(c.telefone)) {
          if (!contatoMap[v] || (c.nome_fixo && !contatoMap[v].nome_fixo)) contatoMap[v] = c;
        }
      }
    }

    // Normalizar telefone (sempre 12 dígitos como chave canônica)
    const normalizarTelefone = (tel) => {
      if (!tel || !tel.startsWith('55')) return tel;
      if (tel.length === 13) return tel.slice(0, 4) + tel.slice(5);
      return tel;
    };

    // ═══════════════════════════════════════════════════════════
    // PASSO 1: Deduplicar — manter a conversa mais recente por telefone
    // Sem buscar mensagens individuais (evita rate limit)
    // ═══════════════════════════════════════════════════════════
    console.log(`📊 Conversas autorizadas: ${visiveis.length} de ${conversas.length} | Válidas (não-bloqueadas): ${conversasValidas.length}`);
    const transferidasValidas = new Map();
    const conversasPorTelNorm = {};
    for (const conversa of conversasValidas) {
      const tel = conversa.cliente_telefone || '';
      if (!tel || tel.trim() === '') {
        console.warn(`⚠️ Conversa sem telefone: ${conversa.id}`);
        continue;
      }
      // Nunca mesclar conversas de instâncias diferentes, mesmo para o mesmo telefone.
      // Preserva também o histórico de conexões antigas/desativadas.
      const chave = `${conversa.connection_id || conversa.instancia || 'legado'}::${normalizarTelefone(tel)}`;
      if (!chave) {
        console.warn(`⚠️ Telefone inválido: ${tel} (conversa ${conversa.id})`);
        continue;
      }

      // A transferência pertence à conversa exata, mesmo quando há duplicatas na conexão.
      if (conversa.atendimento_transferido_para_id) {
        transferidasValidas.set(conversa.id, conversa);
        conversasPorTelNorm[chave] = conversa;
        continue;
      }

      const existente = conversasPorTelNorm[chave];
      if (existente?.atendimento_transferido_para_id) continue;
      if (!existente) {
        conversasPorTelNorm[chave] = conversa;
      } else {
        // Manter a conversa com ultima_mensagem preenchida, ou a mais recente
        const existenteTemMsg = !!(existente.ultima_mensagem);
        const atualTemMsg = !!(conversa.ultima_mensagem);

        if (atualTemMsg && !existenteTemMsg) {
          conversasPorTelNorm[chave] = conversa;
        } else if (atualTemMsg === existenteTemMsg) {
          const dataExistente = new Date(existente.data_ultima_mensagem || existente.created_date || 0);
          const dataAtual = new Date(conversa.data_ultima_mensagem || conversa.created_date || 0);
          if (dataAtual > dataExistente) {
            conversasPorTelNorm[chave] = conversa;
          }
        }
      }
    }

    // ═══════════════════════════════════════════════════════════
    // PASSO 2: Montar resultado final
    // ═══════════════════════════════════════════════════════════
    const unicas = new Map(Object.values(conversasPorTelNorm).map(conversa => [conversa.id, conversa]));
    for (const [id, conversa] of transferidasValidas) unicas.set(id, conversa);

    const resultado = [...unicas.values()].map(conversa => {
      const tel = (conversa.cliente_telefone || '').replace(/\D/g, '');
      // Buscar contato por todas as variantes do número
      let contato = null;
      for (const v of variantes(tel)) {
        if (contatoMap[v]) { contato = contatoMap[v]; break; }
      }

      return {
        id: conversa.id || '',
        cliente_nome: contato?.nome_fixo && contato.nome ? contato.nome : (conversa.cliente_nome || ''),
        cliente_telefone: conversa.cliente_telefone || '',
        whatsapp_id: (conversa.whatsapp_id || '').toLowerCase(),
        ultima_mensagem: conversa.ultima_mensagem || '',
        data_ultima_mensagem: conversa.data_ultima_mensagem || new Date().toISOString(),
        status: conversa.status || 'ativa',
        ultimo_remetente: conversa.ultimo_remetente || null,
        resolucao_ligacao_ate: conversa.resolucao_ligacao_ate || null,
        responsavel_id: conversa.responsavel_id || null,
        responsavel_nome: conversa.responsavel_nome || null,
        responsavel_user_id: conversa.responsavel_user_id || null,
        responsavel_expira_em: conversa.responsavel_expira_em || null,
        usuario_responsavel_id: conversa.usuario_responsavel_id || null,
        usuario_responsavel_nome: conversa.usuario_responsavel_nome || null,
        usuario_responsavel_user_id: conversa.usuario_responsavel_user_id || null,
        atendimento_transferido_para_id: conversa.atendimento_transferido_para_id || null,
        transferencia_ativa: Boolean(conversa.transferencia_ativa_user_id),
        tipo_conexao: conversa.tipo_conexao || null,
        canal_origem: conversa.canal_origem || null,
        provider: conversa.provider || null,
        instancia: conversa.instancia || null,
        connection_id: conversa.connection_id || null,
        phone_number_id_meta: conversa.phone_number_id_meta || null,
        locked_provider: conversa.locked_provider || false,
        bloqueado: conversa.bloqueado || false,
        foto_url: conversa.foto_url || null,
        // Prioridade (estrela) — preservar no cache para a UI não "desmarcar"
        atendimento_prioritario: !!conversa.atendimento_prioritario,
        prioritario_marcado_por_id: conversa.prioritario_marcado_por_id || null,
        prioritario_marcado_por_nome: conversa.prioritario_marcado_por_nome || null,
        prioritario_marcado_em: conversa.prioritario_marcado_em || null,
        prioritario_removido_por_id: conversa.prioritario_removido_por_id || null,
        prioritario_removido_por_nome: conversa.prioritario_removido_por_nome || null,
        prioritario_removido_em: conversa.prioritario_removido_em || null,
        contato: contato ? {
          id: contato.id,
          nome: contato.nome,
          nome_fixo: !!contato.nome_fixo,
          telefone: contato.telefone,
          foto_url: contato.foto_url,
          ultima_atualizacao: contato.ultima_atualizacao
        } : null,
      };
    });

    // Ordenar por data_ultima_mensagem desc
    resultado.sort((a, b) =>
      new Date(b.data_ultima_mensagem || 0) - new Date(a.data_ultima_mensagem || 0)
    );

    console.log(`✅ Retornando ${resultado.length} conversas deduplicas`);
    return Response.json({ conversas: resultado }, { status: 200 });
  } catch (error) {
    console.error('Erro em buscarConversasComContatos:', error.message);
    return Response.json({ error: error.message }, { status: 500 });
  }
});