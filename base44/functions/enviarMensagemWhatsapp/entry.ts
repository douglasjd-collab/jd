import { createClientFromRequest } from 'npm:@base44/sdk@0.8.31';
import { waitUntil } from 'base44:runtime';

import { enviarDapiDireto } from '../../shared/dapiEnvioShared.ts';
import { novaMensagemDeveReabrir } from '../../shared/reaberturaConversaShared.ts';
import { marcarRecebidasAteResposta } from '../../shared/leituraRespostaShared.ts';
import { carregarAcessoWhatsapp, carregarConversaAutorizada } from '../../shared/acessoWhatsappShared.ts';

Deno.serve(async (req) => {
  console.log('='.repeat(80));
  console.log('📤 ENVIAR MENSAGEM WHATSAPP');
  console.log('='.repeat(80));

  try {
    // Ler payload UMA ÚNICA VEZ
    const bodyText = await req.text();
    console.log('📥 Payload recebido:', bodyText.substring(0, 500));

    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me();

    console.log('👤 Usuário:', user?.email);

    if (!user) {
      console.error('❌ Usuário não autenticado');
      return Response.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let payload;
    try {
      payload = JSON.parse(bodyText);
    } catch (e) {
      console.error('❌ Erro ao parsear JSON:', e.message);
      return Response.json({ error: 'JSON inválido' }, { status: 400 });
    }

    const { conversa_id, mensagem_texto, arquivo, forcar_api, resposta_para_texto, resposta_para_nome, resposta_para_message_id, resposta_para_id } = payload;
    let { numero_cliente } = payload;

    console.log('📋 Parâmetros:');
    console.log('  - conversa_id:', conversa_id);
    console.log('  - mensagem_texto:', mensagem_texto?.substring(0, 50));
    console.log('  - numero_cliente:', numero_cliente);
    console.log('  - arquivo:', arquivo ? 'presente' : 'nenhum');
    console.log('📋 Payload completo:', JSON.stringify(payload).substring(0, 200));

    if (!conversa_id) {
      console.error('❌ conversa_id faltando');
      return Response.json({ error: 'conversa_id é obrigatório' }, { status: 400 });
    }

    if (!mensagem_texto?.trim() && !arquivo) {
      console.error('❌ mensagem_texto vazio e nenhum arquivo');
      return Response.json({ error: 'texto ou arquivo é obrigatório' }, { status: 400 });
    }

    if (!numero_cliente) {
      console.error('❌ numero_cliente faltando');
      return Response.json({ error: 'numero_cliente é obrigatório' }, { status: 400 });
    }

    const autorizado = await carregarConversaAutorizada({
      base44, user, conversaId: conversa_id, consultarCanalDireto: true,
    });
    if ('erro' in autorizado) {
      const temporario = autorizado.status === 429 || autorizado.status === 503;
      const aguardarSegundos = autorizado.status === 429 ? 10 : 2;
      return Response.json({
        error: temporario ? 'Validação temporariamente indisponível. O envio ainda não foi iniciado.' : autorizado.erro,
        success: false,
        ...(temporario ? { codigo: 'VALIDACAO_ENVIO_TEMPORARIA', envio_iniciado: false, aguardar_segundos: aguardarSegundos } : {}),
      }, {
        status: autorizado.status,
        ...(temporario ? { headers: { 'Retry-After': String(aguardarSegundos) } } : {}),
      });
    }
    const conversaDoBanco = autorizado.conversa;

    // ── Encaminhar mídia: aceitar arquivo.url como alternativa ao base64 ──
    // Permite que o frontend encaminhe mídias já no storage sem baixá-las no browser
    // (evita problemas de CORS ebytes desnecessários no client).
    if (arquivo && arquivo.url && !arquivo.base64 && !arquivo.preuploaded_dapi) {
      try {
        console.log('🔗 Baixando mídia do URL para reenvio:', arquivo.url);
        const mediaResp = await fetch(arquivo.url);
        if (!mediaResp.ok) {
          return Response.json({
            error: 'Falha ao baixar mídia do URL: HTTP ' + mediaResp.status,
            success: false
          }, { status: 400 });
        }
        const mediaBuf = await mediaResp.arrayBuffer();
        const bytes = new Uint8Array(mediaBuf);
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        arquivo.base64 = btoa(bin);
        if (!arquivo.tipo) arquivo.tipo = mediaResp.headers.get('content-type') || 'application/octet-stream';
        if (!arquivo.nome) arquivo.nome = (arquivo.url.split('?')[0].split('/').pop()) || `midia_${Date.now()}`;
        arquivo.tamanho = bytes.length;
        console.log('✅ Mídia baixada server-side:', { tipo: arquivo.tipo, tamanho: bytes.length, nome: arquivo.nome });
      } catch (e) {
        return Response.json({
          error: 'Erro ao baixar mídia para encaminhamento: ' + e.message,
          success: false
        }, { status: 500 });
      }
    }

    // Buscar empresa e credenciais
    let evolutionApiKey, evolutionApiUrl, instanceName;
    let empresaId = payload.empresa_id || user.empresa_id;
    let empresa = null;

    empresaId = conversaDoBanco.empresa_id;

    if (conversaDoBanco.transferencia_ativa_user_id) {
      // A autorização pontual só permite enviar ao contato e na instância desta conversa.
      const whatsappId = String(conversaDoBanco.whatsapp_id || '');
      numero_cliente = whatsappId.endsWith('@g.us') || whatsappId.endsWith('@lid')
        ? whatsappId
        : conversaDoBanco.cliente_telefone;
      if (!numero_cliente) {
        return Response.json({ error: 'Contato inválido para o envio', success: false }, { status: 409 });
      }
    }

    const camposResponsavel = (nome, colaboradorId) => {
      const endereco = String(conversaDoBanco?.whatsapp_id || conversaDoBanco?.cliente_telefone || '');
      if (payload.finalizar_apos_envio || conversaDoBanco.transferencia_ativa_user_id || endereco.includes('@g.us')) return {};
      const id = colaboradorId || user.colaborador_id || user.id;
      return {
        responsavel_id: id,
        responsavel_nome: nome,
        responsavel_user_id: user.id,
        usuario_responsavel_id: id,
        usuario_responsavel_nome: nome,
        usuario_responsavel_user_id: user.id,
        responsavel_expira_em: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      };
    };

    // ── Reabertura automática ────────────────────────────────────────────────
    // Mensagem enviada pelo CRM para uma conversa Finalizada reabre a MESMA conversa
    // (histórico, responsável e canal preservados, sem duplicar registro e sem
    // devolver a estrela de prioridade removida na finalização).
    const camposReaberturaConversa = novaMensagemDeveReabrir(conversaDoBanco) ? { status: 'ativa' } : {};
    if (camposReaberturaConversa.status) {
      console.log('🔓 Conversa finalizada será reaberta pelo envio do CRM:', conversa_id);
    }

    // Resumo da conversa devolvido no envio CONFIRMADO. Somente a conversa alvo
    // passa a "Em atendimento", com o responsável do envio e 30 minutos de
    // validade. Envio com falha ou pendente nunca chega neste ponto.
    const resumoConversaEnvio = (nome, colaboradorId) => ({
      ...camposReaberturaConversa,
      ...camposResponsavel(nome, colaboradorId),
      ultimo_remetente: 'vendedor',
      data_ultima_mensagem: new Date().toISOString(),
    });

    // Responder pelo CRM implica ter visto a conversa: registra a leitura do
    // atendente na conversa alvo para o alerta de não respondida sair.
    const marcarVistaDoAtendente = async (empresaIdVista, referencia) => {
      if (!user?.id || !empresaIdVista || !conversa_id || !referencia) return;
      const chave = { empresa_id: empresaIdVista, usuario_id: user.id, conversa_id };
      const registros = await base44.asServiceRole.entities.LeituraConversaWhatsapp.filter(chave, '-vista_ate', 1);
      if (!registros.length) {
        await base44.asServiceRole.entities.LeituraConversaWhatsapp.create({ ...chave, vista_ate: referencia });
      } else if ((registros[0].vista_ate || '') < referencia) {
        await base44.asServiceRole.entities.LeituraConversaWhatsapp.update(registros[0].id, { vista_ate: referencia });
      }
    };

    // A empresa (credenciais Meta/Evolution) só é buscada quando o canal
    // resolvido precisa dela: o envio D-API não usa essas credenciais e
    // economiza uma leitura no caminho crítico.
    let empresaPromise = null;
    const obterEmpresa = () => {
      if (!empresaPromise && empresaId) {
        empresaPromise = base44.asServiceRole.entities.Empresa.get(empresaId)
          .catch((e) => { console.warn('⚠️ Erro ao buscar empresa:', e.message); return null; });
      }
      return empresaPromise;
    };
    if (!empresaId) console.warn('⚠️ empresaId não disponível');

    const instanciaConversa = conversaDoBanco?.instancia || '';
    const tipoConexaoConversa = conversaDoBanco?.tipo_conexao || '';
    const providerSalvo = conversaDoBanco?.provider || null;
    const canalOrigem = conversaDoBanco?.canal_origem || null;

    // ── D-API: Buscar conexão amarrada à conversa (NUNCA fallback automático) ──
    // Regra: a conexão usada no envio DEVE ser exatamente a conexão ativa salva na
    // conversa (connection_id) — ou a conexão amarrada pela instancia (session_id)
    // que a última mensagem recebida definiu. NÃO há fallback para "qualquer D-API
    // ativa da empresa". Se a conversa é D-API mas nenhuma conexão casar, o envio
    // é bloqueado e o usuário é solicitado a escolher a API manualmente.
    let conexaoDapi = null;
    if (empresaId) {
      try {
        if (conversaDoBanco?.connection_id) {
          try {
            const conexaoEspecifica = await base44.asServiceRole.entities.WhatsappConnection.get(conversaDoBanco.connection_id);
            if (conexaoEspecifica?.provider_type === 'dapi' && conexaoEspecifica.is_active && conexaoEspecifica.empresa_id === empresaId) {
              conexaoDapi = conexaoEspecifica;
            }
          } catch (_) {}
        }
        if (!conexaoDapi && instanciaConversa && !conversaDoBanco.transferencia_ativa_user_id) {
          // Casar pela instancia (session_id) que o webhook gravou no inbound.
          try {
            const matches = await base44.asServiceRole.entities.WhatsappConnection.filter({
              empresa_id: empresaId,
              provider_type: 'dapi',
              session_id: instanciaConversa,
              is_active: true
            }, '-created_date', 1);
            conexaoDapi = matches[0] || null;
            if (conexaoDapi) {
              console.log('✅ D-API conexão amarrada pela instancia:', conexaoDapi.id, conexaoDapi.session_id);
            }
          } catch (e) {
            console.warn('⚠️ Erro ao buscar D-API por session_id:', e.message);
          }
        }
        if (conexaoDapi) {
          console.log('✅ D-API conexão amarrada à conversa:', conexaoDapi.id, conexaoDapi.session_id);
        }
      } catch (e) {
        console.warn('⚠️ Erro ao buscar conexão D-API:', e.message);
      }
    }

    // A empresa (credenciais Meta/Evolution/Instagram) só é aguardada depois de
    // o canal ser resolvido: o envio D-API não usa essas credenciais e economiza
    // uma leitura no caminho crítico.

    // Canal da conversa é D-API? A conexão da própria conversa é a fonte de
    // verdade — ela nunca é trocada por outra instância.
    // NOTA: não usar `canalAtendimento === 'dapi'` aqui — essa variável é declarada
    // MAIS ABAIXO e dispararia um ReferenceError de TDZ, derrubando todos os envios
    // com HTTP 500. providerSalvo/canalOrigem/tipoConexaoConversa cobrem os mesmos casos
    // (alteração de canal pelo seletor do header grava os três simultaneamente).
    const conversaExigeDapi =
      providerSalvo === 'dapi' ||
      canalOrigem === 'dapi' ||
      tipoConexaoConversa === 'dapi' ||
      conversaDoBanco?.canal_atendimento === 'dapi' ||
      conversaDoBanco?.canal_preferencial === 'dapi';
    // Se a conversa exige D-API mas nenhuma conexão casou — ou se a conversa é
    // antiga e não tem canal definido — o vínculo é AUTOMÁTICO: usamos a
    // instância que o atendente tem liberação, preservando a instância da
    // conversa quando ela ainda existe. Nunca pedimos seleção manual.
    let canalForcado: string | null = null;
    const conversaSemCanal =
      !canalOrigem && !providerSalvo && !tipoConexaoConversa &&
      !conversaDoBanco?.canal_atendimento && !conversaDoBanco?.canal_preferencial;
    if (!conexaoDapi && !conversaDoBanco.transferencia_ativa_user_id && (conversaExigeDapi || conversaSemCanal) && empresaId) {
      try {
        const acessoEnvio = await carregarAcessoWhatsapp({ db: base44.asServiceRole.entities, user, empresaId });
        const ativas = await base44.asServiceRole.entities.WhatsappConnection.filter(
          { empresa_id: empresaId, provider_type: 'dapi', is_active: true }, '-created_date', 100);
        const permitidas = acessoEnvio.irrestrito
          ? ativas
          : ativas.filter((c: any) => acessoEnvio.conexoesPermitidas.includes(c.id));
        const daInstancia = instanciaConversa ? permitidas.find((c: any) => c.session_id === instanciaConversa) : null;
        conexaoDapi = daInstancia || permitidas[0] || null;
        if (conexaoDapi) {
          await base44.asServiceRole.entities.ConversaWhatsapp.update(conversa_id, {
            connection_id: conexaoDapi.id,
            instancia: conexaoDapi.session_id,
            provider: 'dapi',
            tipo_conexao: 'dapi',
            canal_origem: 'dapi',
            locked_provider: true,
          });
          canalForcado = 'dapi';
          console.log('✅ Canal vinculado automaticamente:', conexaoDapi.id, conexaoDapi.session_id);
        }
      } catch (e) {
        console.warn('⚠️ Falha ao vincular canal automaticamente:', e.message);
      }
    }

    if ((conversaExigeDapi || conversaDoBanco.transferencia_ativa_user_id) && !conexaoDapi) {
      return Response.json({
        error: 'Nenhum canal de WhatsApp liberado para o seu usuário. Solicite a liberação ao administrador.',
        success: false,
      }, { status: 400 });
    }

    // ── FONTE DE VERDADE DO CANAL ────────────────────────────────────────────
    const phoneNumberIdConversa = conversaDoBanco?.phone_number_id_meta || null;

    // Fonte de verdade: canal_origem e provider são campos travados definidos no webhook.
    // phone_number_id_meta NÃO deve forçar Meta sozinho — ele é apenas uma credencial auxiliar.
    // Se canal_origem for 'evolution', é Evolution mesmo que haja phone_number_id_meta.
    const canalAtendimento =
      canalForcado === 'dapi' ? 'dapi' :
      canalOrigem === 'meta' ? 'meta_oficial' :
      canalOrigem === 'instagram' ? 'instagram' :
      canalOrigem === 'evolution' ? 'evolution' :
      canalOrigem === 'dapi' ? 'dapi' :
      providerSalvo === 'whatsapp_meta' ? 'meta_oficial' :
      providerSalvo === 'instagram' ? 'instagram' :
      providerSalvo === 'evolution' ? 'evolution' :
      providerSalvo === 'dapi' ? 'dapi' :
      tipoConexaoConversa === 'dapi' ? 'dapi' :
      conversaDoBanco?.canal_atendimento ||
      conversaDoBanco?.canal_preferencial ||
      tipoConexaoConversa ||
      'evolution';

    // ── VERSÃO DINÂMICA DA API META ──────────────────────────────────────
    // Só é necessária nos canais Meta/Instagram: no envio D-API essa leitura
    // extra era feita em toda mensagem sem ser usada (atrasava o envio).
    let metaApiVersion = 'v23.0';
    if (empresaId && canalAtendimento !== 'dapi') {
      try {
        const configsVersao = await base44.asServiceRole.entities.ConfiguracaoSistema.filter({
          chave: `meta_api_versao_${empresaId}`,
          empresa_id: empresaId
        }, '-created_date', 1);
        if (configsVersao?.length > 0 && configsVersao[0].valor) {
          metaApiVersion = configsVersao[0].valor;
          console.log(`📌 Versão Meta API carregada da config: ${metaApiVersion}`);
        }
      } catch (_) {}
    }
    // ─────────────────────────────────────────────────────────────────────

    console.log(`🧭 [ENVIO] canal_origem=${canalOrigem} | provider=${providerSalvo} | canalAtendimento resolvido=${canalAtendimento}`);
    console.log(`📥 [ENVIO] tipo_conexao=${tipoConexaoConversa} | instancia=${instanciaConversa}`);

    // Credenciais da empresa (Meta/Evolution/Instagram): desnecessárias na D-API.
    if (canalAtendimento !== 'dapi') {
      if (empresaId) {
        empresa = await obterEmpresa();
        if (empresa) {
          instanceName = empresa.evolution_instance_name;
          evolutionApiKey = empresa.evolution_api_key;
          evolutionApiUrl = empresa.evolution_url;
          console.log('📦 Credenciais da empresa carregadas:', { instanceName, url: evolutionApiUrl });
        } else {
          console.warn('⚠️ Empresa não encontrada para id:', empresaId);
        }
      }
      // Fallback para variáveis de ambiente APENAS se empresa não tiver config própria
      if (!evolutionApiKey) evolutionApiKey = Deno.env.get('EVOLUTION_API_KEY');
      if (!evolutionApiUrl) evolutionApiUrl = Deno.env.get('EVOLUTION_API_URL');
      if (!instanceName) instanceName = Deno.env.get('EVOLUTION_INSTANCE_NAME');
      console.log('🔧 URL Evolution final:', evolutionApiUrl);
      console.log('🔧 Instance final:', instanceName);
    }

    // ── INSTAGRAM DIRECT ──────────────────────────────────────────────────
    // Detectar Instagram independente do forcar_api enviado pelo frontend
    const conversaEhInstagram =
      tipoConexaoConversa === 'instagram' ||
      instanciaConversa === 'INSTAGRAM' ||
      String(payload.numero_cliente || '').startsWith('ig_');

    if (conversaEhInstagram) {
      console.log('📸 Conversa é Instagram Direct — usando API do Instagram');

      const igToken = empresa?.instagram_access_token;
      if (!igToken) {
        return Response.json({ error: 'Access Token do Instagram não configurado. Configure na aba Instagram das Configurações.' }, { status: 400 });
      }

      // numero_cliente para Instagram é no formato "ig_SENDER_ID"
      const recipientId = numero_cliente.replace(/^ig_/, '');

      let igPayload;
      if (mensagem_texto?.trim()) {
        igPayload = { recipient: { id: recipientId }, message: { text: mensagem_texto.trim() } };
      } else {
        return Response.json({ error: 'Apenas texto é suportado no Instagram Direct por enquanto.' }, { status: 400 });
      }

      console.log('📤 Enviando via Instagram API — recipientId:', recipientId);
      const igResp = await fetch(`https://graph.facebook.com/${metaApiVersion}/me/messages?access_token=${igToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(igPayload)
      });

      const igText = await igResp.text();
      console.log('📥 Instagram API status:', igResp.status, igText.substring(0, 300));

      if (!igResp.ok) {
        let errMsg = 'Erro ao enviar mensagem via Instagram';
        try { errMsg = JSON.parse(igText)?.error?.message || errMsg; } catch (_) {}
        return Response.json({ error: errMsg, details: igText, success: false }, { status: 400 });
      }

      const igData = JSON.parse(igText);
      const msgId = igData.message_id || `ig_${Date.now()}`;

      // Buscar nome real do colaborador para Instagram também
      let nomeAtendenteIg = user?.full_name || user?.email || 'Atendente';
      let colaboradorIg;
      try {
        const colabsIg = await base44.asServiceRole.entities.Colaborador.filter({ user_id: user.id }, '-created_date', 1);
        colaboradorIg = colabsIg?.[0];
        if (colaboradorIg) nomeAtendenteIg = colabsIg[0].nome || colabsIg[0].nome_completo || nomeAtendenteIg;
      } catch (_) {}

      // Salvar mensagem no banco
      const novaMensagem = await base44.asServiceRole.entities.MensagemWhatsapp.create({
        conversa_id: conversa_id,
        empresa_id: empresaId,
        remetente: 'vendedor',
        usuario_id: user.id,
        usuario_nome: nomeAtendenteIg,
        atendente_nome: nomeAtendenteIg,
        tipo_conteudo: 'texto',
        texto: mensagem_texto.trim(),
        whatsapp_message_id: msgId,
        data_envio: new Date().toISOString(),
        status: 'enviada',
      });

      await marcarRecebidasAteResposta(base44.asServiceRole.entities, novaMensagem.empresa_id, conversa_id, novaMensagem.data_envio)
        .catch(e => console.error('⚠️ Erro ao confirmar leitura após resposta:', e.message));

      await base44.asServiceRole.entities.ConversaWhatsapp.update(conversa_id, {
        ...camposReaberturaConversa,
        ...camposResponsavel(nomeAtendenteIg, colaboradorIg?.id),
        ultima_mensagem: mensagem_texto.trim().substring(0, 100),
        data_ultima_mensagem: new Date().toISOString(),
        ia_atendendo: false, ia_aguardando_humano: false,
          ultimo_remetente: 'vendedor',
      });

      console.log('✅ Mensagem Instagram enviada e salva:', novaMensagem.id);
      await marcarVistaDoAtendente(novaMensagem.empresa_id, novaMensagem.data_envio)
        .catch(e => console.error('⚠️ Erro ao registrar leitura do atendente:', e.message));
      return Response.json({
        success: true,
        message_id: novaMensagem.id,
        whatsapp_id: msgId,
        conversa: resumoConversaEnvio(nomeAtendenteIg, colaboradorIg?.id),
      });
    }
    // ── FIM INSTAGRAM ──────────────────────────────────────────────────────

    // ── DETERMINAR PROVEDOR PELO CANAL FIXO DO ATENDIMENTO ──────────────────
    // canalAtendimento é a fonte de verdade para envio — não muda automaticamente por webhook.
    const conversaEhMetaOficial =
      canalAtendimento === 'meta_oficial' ||
      canalAtendimento === 'META_OFICIAL';

    // Credenciais Meta: preferir phone_number_id da conversa (número específico que recebeu)
    const phoneNumberIdMeta = conversaDoBanco?.phone_number_id_meta || empresa?.whatsapp_phone_number_id;
    const accessTokenMeta = empresa?.whatsapp_access_token;

    const temCredenciaisMeta = !!(accessTokenMeta && phoneNumberIdMeta);
    const temCredenciaisEvolution = !!(evolutionApiKey && evolutionApiUrl && instanceName);

    let usaMetaOficial;
    if (conversaEhMetaOficial) {
      // Canal da conversa = Meta Oficial
      if (!temCredenciaisMeta) {
        return Response.json({
          error: 'Esta conversa é da API Oficial Meta, mas as credenciais Meta (token/phone_number_id) não estão configuradas. Configure em Configurações > WhatsApp Meta.',
          success: false
        }, { status: 400 });
      }
      usaMetaOficial = true;
      console.log('🟢 Provedor automático: API Oficial Meta (tipo_conexao:', tipoConexaoConversa, ' | phone_number_id:', phoneNumberIdMeta, ')');
    } else if (canalAtendimento === 'dapi') {
      // A conexão D-API já foi validada acima. Não exigir credenciais Evolution
      // só porque a conversa possui um identificador de instância.
      usaMetaOficial = false;
    } else if (
      canalAtendimento === 'evolution' ||
      canalAtendimento === 'empresa' ||
      canalAtendimento === 'usuario' ||
      tipoConexaoConversa === 'empresa' ||
      tipoConexaoConversa === 'usuario' ||
      instanciaConversa
    ) {
      // Canal da conversa = Evolution API
      if (!temCredenciaisEvolution) {
        return Response.json({
          error: 'Esta conversa é da Evolution API, mas as credenciais Evolution não estão configuradas. Configure em Configurações > WhatsApp.',
          success: false
        }, { status: 400 });
      }
      usaMetaOficial = false;
      console.log('🟣 Provedor automático: Evolution API (instancia:', instanciaConversa || instanceName, ')');
    } else if (forcar_api === 'meta_oficial') {
      // Fallback explícito do frontend (legado)
      usaMetaOficial = temCredenciaisMeta;
    } else {
      // Fallback: preferência da empresa
      const apiPreferida = empresa?.whatsapp_api_preferida || 'auto';
      if (apiPreferida === 'meta_oficial') {
        usaMetaOficial = temCredenciaisMeta;
      } else if (apiPreferida === 'evolution') {
        usaMetaOficial = false;
      } else {
        usaMetaOficial = !temCredenciaisEvolution && temCredenciaisMeta;
      }
      console.log('⚙️ Provedor por preferência da empresa:', usaMetaOficial ? 'Meta' : 'Evolution');
    }

    // ── REAÇÃO (emoji único como resposta) ─────────────────────────────────
    // No WhatsApp, reagir a uma mensagem com um emoji (ex: 👍) gruda o emoji como
    // reação na mensagem original — NÃO cria uma bolha de texto "solta". Detectamos
    // esse padrão (texto = 1 emoji + resposta_para_message_id) e aplicamos como
    // reação na mensagem original, enviando ao WhatsApp (D-API/Evolution/Meta) e
    // atualizando o campo `reaction` no banco.
    const EMOJI_REACAO_RE = /^(\p{Extended_Pictographic}(\p{Emoji_Modifier}|\uFE0F\u200D\p{Extended_Pictographic})*\uFE0F?)$/u;
    const textoTrimReacao = (mensagem_texto || '').trim();
    const isReacaoEmoji =
      !arquivo &&
      !!textoTrimReacao &&
      EMOJI_REACAO_RE.test(textoTrimReacao) &&
      !!resposta_para_message_id;

    if (isReacaoEmoji) {
      const emojiReacao = textoTrimReacao;
      console.log(`👍 Reação detectada: "${emojiReacao}" → mensagem ${resposta_para_message_id}`);

      // O Bate-Papo já informa o ID local. get evita consumir entity_list,
      // cujo limite compartilhado causava erro 500 antes de enviar a reação.
      let original = null;
      if (resposta_para_id) {
        original = await base44.asServiceRole.entities.MensagemWhatsapp.get(String(resposta_para_id));
      } else {
        // Compatibilidade com callers antigos, sempre limitada à conversa.
        const originais = await base44.asServiceRole.entities.MensagemWhatsapp.filter({
          conversa_id,
          whatsapp_message_id: String(resposta_para_message_id)
        }, '-created_date', 1);
        original = originais?.[0] || null;
      }
      if (!original || original.conversa_id !== conversa_id ||
          original.empresa_id !== conversaDoBanco?.empresa_id ||
          String(original.whatsapp_message_id) !== String(resposta_para_message_id)) {
        return Response.json({
          success: false,
          error: 'A mensagem original não pertence a esta conversa ou não está disponível.'
        }, { status: 400 });
      }

      // Número normalizado para envio da reação (E.164 Brasil sem "+")
      let numeroReacao = String(numero_cliente || '').replace(/\D/g, '').replace(/@.*$/, '');
      if (!numeroReacao.startsWith('55') && numeroReacao.length >= 10 && numeroReacao.length <= 11) {
        numeroReacao = '55' + numeroReacao;
      }

      // Enviar a reação ao WhatsApp conforme o provedor (best-effort)
      try {
        if (conexaoDapi && !conversaEhMetaOficial && canalAtendimento !== 'instagram') {
          const rr = await base44.functions.invoke('whatsappService', {
            connectionId: conexaoDapi.id,
            action: 'sendReaction',
            phoneNumber: numeroReacao,
            messageId: String(resposta_para_message_id),
            emoji: emojiReacao
          });
          console.log('📡 D-API sendReaction:', rr?.data?.success, rr?.data?.data?.messageId || rr?.data?.data?.message?.id);
        } else if (usaMetaOficial && accessTokenMeta && phoneNumberIdMeta) {
          const metaReactionUrl = `https://graph.facebook.com/${metaApiVersion}/${phoneNumberIdMeta}/messages`;
          const metaReactionResp = await fetch(metaReactionUrl, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${accessTokenMeta}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              messaging_product: 'whatsapp',
              to: numeroReacao,
              type: 'reaction',
              reaction: { message_id: String(resposta_para_message_id), emoji: emojiReacao }
            })
          });
          console.log('📡 Meta reaction status:', metaReactionResp.status);
        } else if (!usaMetaOficial && temCredenciaisEvolution) {
          const baseUrlEvo = evolutionApiUrl.replace(/\/$/, '');
          const evoUrl = `${baseUrlEvo}/message/sendReaction/${instanceName}`;
          await fetch(evoUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'apikey': evolutionApiKey },
            body: JSON.stringify({
              number: numeroReacao,
              key: { id: String(resposta_para_message_id) },
              reaction: emojiReacao
            })
          });
          console.log('📡 Evolution sendReaction enviada');
        }
      } catch (e) {
        console.warn('⚠️ Erro ao enviar reação ao WhatsApp (atualizando local mesmo assim):', e.message);
      }

      if (original) {
        await base44.asServiceRole.entities.MensagemWhatsapp.update(original.id, {
          reaction: emojiReacao
        });
        console.log(`✅ Reação "${emojiReacao}" aplicada à mensagem ${original.id}`);

        await base44.asServiceRole.entities.ConversaWhatsapp.update(conversa_id, {
          ultima_mensagem: emojiReacao,
          data_ultima_mensagem: new Date().toISOString(),
          ia_atendendo: false, ia_aguardando_humano: false,
          ultimo_remetente: 'vendedor'
        });

        return Response.json({
          success: true,
          reaction: true,
          message_id: original.id,
          emoji: emojiReacao,
          whatsapp_id: resposta_para_message_id
        });
      }

      console.warn('⚠️ Mensagem original não encontrada para reação — segue como reply normal');
      // (segue o fluxo normal de envio de texto/reply)
    }

    // ── ENVIO VIA D-API ──────────────────────────────────────────────────────
    // Só usar D-API quando o canal salvo na conversa for D-API EXATAMENTE. Nunca
    // sequestrar conversas Evolution/Meta/Instagram mesmo que exista conexão D-API.
    if (conexaoDapi && canalAtendimento === 'dapi') {
      console.log('🟦 Provedor automático: D-API (session_id:', conexaoDapi.session_id, ')');

      // Normalizar número para D-API: apenas números, com DDI
      let numeroDapi = numero_cliente.replace(/\D/g, '');
      // Se não começar com 55 e for número BR (10-11 dígitos), adicionar 55
      if (!numeroDapi.startsWith('55') && numeroDapi.length >= 10 && numeroDapi.length <= 11) {
        numeroDapi = '55' + numeroDapi;
      }
      // Remover @lid, @g.us, etc
      numeroDapi = numeroDapi.replace(/@.*$/, '');

      console.log('📱 Número D-API:', numeroDapi);

      // ── D-API: montar contextInfo para resposta (quote) ──────────────────
      // A D-API usa o schema Baileys (contextInfo) para renderizar a citação
      // no WhatsApp. Sem isso, áudios enviados como reply aparecem "soltos",
      // sem o bloco de citação da mensagem original.
      // IMPORTANTE: este bloco deve rodar ANTES da detecção de tipo de mídia,
      // pois dapiActionParams (abaixo) já referencia dapiContextInfo ao montar
      // o payload de áudio — declarar depois causaria ReferenceError de TDZ.
      let dapiContextInfo = null;
      if (resposta_para_message_id) {
        try {
          const originaisCtx = await base44.asServiceRole.entities.MensagemWhatsapp.filter(
            { whatsapp_message_id: String(resposta_para_message_id) }, '-created_date', 5
          );
          const originalCtx = (originaisCtx && originaisCtx.length > 0)
            ? (originaisCtx.find(m => m.empresa_id === empresaId) || originaisCtx[0])
            : null;
          const jidCliente = `${numeroDapi}@s.whatsapp.net`;
          let participantJid = jidCliente;
          // Se a mensagem original foi enviada pelo vendedor, o participant é o nosso JID
          if (originalCtx?.remetente === 'vendedor' && conexaoDapi?.phone_number) {
            const meuNum = String(conexaoDapi.phone_number).replace(/\D/g, '');
            participantJid = `${meuNum}@s.whatsapp.net`;
          }
          dapiContextInfo = {
            stanzaId: String(resposta_para_message_id),
            participant: participantJid,
            remoteJid: jidCliente,
            quotedMessage: { conversation: resposta_para_texto || originalCtx?.texto || '' }
          };
          console.log('💬 D-API contextInfo montado para reply:', dapiContextInfo);
        } catch (e) {
          console.warn('⚠️ Erro ao montar contextInfo D-API:', e.message);
        }
      }

      // Determinar tipo de conteúdo e ação D-API (texto ou mídia)
      let tipoConteudoDapi = 'texto';
      let arquivoUrlDapi = null;
      // URL permanente do storage, usada no histórico: o data URI do áudio serve só para o envio.
      let arquivoUrlPermanenteDapi = null;
      let dapiAction = 'sendText';
      let dapiActionParams = {};

      if (arquivo && (arquivo.base64 || (arquivo.preuploaded_dapi && arquivo.url))) {
        // Caminho rápido: arquivo já foi enviado uma vez pelo navegador.
        const nomeUploadDapi = arquivo.nome || `arquivo_${Date.now()}`;
        const tipoArq = arquivo.tipo || '';
        if (arquivo.preuploaded_dapi && arquivo.url) {
          arquivoUrlDapi = arquivo.url;
          console.log('⚡ D-API mídia pré-enviada: usando URL direta do storage');
        } else if (tipoArq.startsWith('audio/') && arquivo.base64) {
          // O campo audio da D-API recebe o MP3 em data URI.
          const base64Limpo = String(arquivo.base64).includes(',')
            ? String(arquivo.base64).split(',').pop()
            : String(arquivo.base64);
          arquivoUrlDapi = `data:${tipoArq || 'audio/mpeg'};base64,${base64Limpo}`;
          // Guardar o áudio no storage: o histórico precisa de uma URL permanente
          // para o player carregar sozinho ao reabrir a conversa. Um base64 de
          // centenas de KB não pode ficar gravado no cadastro da mensagem.
          try {
            const binAudio = atob(base64Limpo);
            const bytesAudio = new Uint8Array(binAudio.length);
            for (let i = 0; i < binAudio.length; i++) bytesAudio[i] = binAudio.charCodeAt(i);
            const fileAudio = new File([bytesAudio], nomeUploadDapi, { type: tipoArq || 'audio/mpeg' });
            const uploadAudio = await base44.integrations.Core.UploadFile({ file: fileAudio });
            arquivoUrlPermanenteDapi = uploadAudio?.file_url || null;
            console.log('🎵 Áudio enviado ao storage:', arquivoUrlPermanenteDapi);
          } catch (uploadAudioErr) {
            console.warn('⚠️ Upload do áudio para o storage falhou:', uploadAudioErr.message);
          }
        } else try {
          const base64Limpo = String(arquivo.base64).includes(',') ? String(arquivo.base64).split(',').pop() : String(arquivo.base64);
          const binaryStrDapi = atob(base64Limpo);
          const bytesDapi = new Uint8Array(binaryStrDapi.length);
          for (let i = 0; i < binaryStrDapi.length; i++) bytesDapi[i] = binaryStrDapi.charCodeAt(i);
          const mimeUploadDapi = arquivo.tipo || 'application/octet-stream';
          const fileUploadDapi = new File([bytesDapi], nomeUploadDapi, { type: mimeUploadDapi });
          const uploadResDapi = await base44.integrations.Core.UploadFile({ file: fileUploadDapi });
          arquivoUrlDapi = uploadResDapi?.file_url || null;
        } catch (uploadErr) {
          console.error('⚠️ Erro ao fazer upload do arquivo para D-API:', uploadErr.message);
          return Response.json({ error: 'Erro ao preparar arquivo para envio: ' + uploadErr.message, success: false }, { status: 500 });
        }

        if (!arquivoUrlDapi) {
          return Response.json({ error: 'Falha ao gerar URL do arquivo para envio via D-API', success: false }, { status: 500 });
        }

        if (tipoArq === 'image/webp' || arquivo.is_sticker) {
          tipoConteudoDapi = 'figurinha';
          dapiAction = 'sendSticker';
          dapiActionParams = { stickerUrl: arquivoUrlDapi };
        } else if (tipoArq.startsWith('image')) {
          tipoConteudoDapi = 'imagem';
          dapiAction = 'sendImage';
          dapiActionParams = { imageUrl: arquivoUrlDapi, caption: mensagem_texto?.trim() || '', contextInfo: dapiContextInfo };
        } else if (tipoArq.startsWith('audio')) {
          tipoConteudoDapi = 'audio';
          dapiAction = 'sendAudio';
          dapiActionParams = { audioUrl: arquivoUrlDapi, contextInfo: dapiContextInfo };
        } else if (tipoArq.startsWith('video')) {
          tipoConteudoDapi = 'video';
          dapiAction = 'sendVideo';
          dapiActionParams = { videoUrl: arquivoUrlDapi, caption: mensagem_texto?.trim() || '', contextInfo: dapiContextInfo };
        } else {
          // Planilhas e outros documentos não são PDF: só o PDF abre no
          // visualizador; os demais são exibidos/baixados como documento.
          const ehPdf = tipoArq.includes('pdf') || /\.pdf$/i.test(arquivo.nome || nomeUploadDapi);
          tipoConteudoDapi = ehPdf ? 'pdf' : 'documento';
          dapiAction = 'sendDocument';
          dapiActionParams = {
            documentUrl: arquivoUrlDapi,
            caption: mensagem_texto?.trim() || '',
            fileName: arquivo.nome || nomeUploadDapi,
            mimeType: tipoArq,
            contextInfo: dapiContextInfo,
          };
        }
      } else if (!mensagem_texto || !mensagem_texto.trim()) {
        return Response.json({ error: 'Mensagem de texto é obrigatória para D-API' }, { status: 400 });
      }

      const textoEnviar = mensagem_texto?.trim() || '';

      // Garantir que contextInfo (reply/quote) seja repassado também para texto.
      // Antes o contextInfo só era incluído em dapiActionParams para áudio; para
      // texto puro (sendText) ele ficava vazio e a citação não aparecia no WhatsApp.
      if (dapiAction === 'sendText' && dapiContextInfo) {
        dapiActionParams.contextInfo = dapiContextInfo;
      }

      let confirmacaoDapi = null;
      // Envio direto à D-API (sem a função intermediária whatsappService, que
      // custava ~3s por mensagem e atrasava a confirmação de envio no chat).
      try {
        // Nome do atendente buscado em paralelo com o envio.
        const nomeAtendentePromise = base44.asServiceRole.entities.Colaborador
          .filter({ user_id: user.id }, '-created_date', 1)
          .then((cols) => cols?.[0] || null)
          .catch(() => null);

        const startTime = Date.now();
        const serviceResult = await enviarDapiDireto(conexaoDapi, dapiAction, numeroDapi, textoEnviar, dapiActionParams);
        const responseTime = Date.now() - startTime;

        console.log('📡 Resposta D-API:', serviceResult);

        if (!serviceResult?.success) {
          // Erro no envio D-API
          const erroDetalhes = serviceResult?.data?.error || serviceResult?.error || 'Erro desconhecido';
          const httpStatus = serviceResult?.data?.httpStatus || serviceResult?.httpStatus || 0;
          const traceId = serviceResult?.data?.traceId || 'N/A';

          console.error('❌ Erro D-API:', {
            error: erroDetalhes,
            httpStatus,
            traceId,
            responseTime,
            sessionId: conexaoDapi.session_id,
            phoneNumber: numeroDapi,
            textLength: textoEnviar.length
          });

          // Registrar log de erro
          try {
            await base44.entities.WhatsappConnectionLog.create({
              empresa_id: empresaId,
              connection_id: conexaoDapi.id,
              event_type: 'message.sent',
              direction: 'outbound',
              payload_json: JSON.stringify({
                action: dapiAction,
                sessionId: conexaoDapi.session_id,
                phoneNumber: numeroDapi,
                text: textoEnviar,
                ...dapiActionParams
              }),
              response_json: JSON.stringify(serviceResult),
              error_message: `${erroDetalhes} (HTTP ${httpStatus}, traceId: ${traceId})`,
              response_time_ms: responseTime,
              created_at: new Date().toISOString()
            });
          } catch (logErr) {
            console.error('⚠️ Erro ao registrar log D-API:', logErr.message);
          }

          // Sessão inexistente na D-API: a conexão ficou órfã (sessão removida/recriada
          // no painel da D-API). Marcar o canal como desconectado para a tela de
          // configuração mostrar o estado real, em vez de "conectado".
          if (httpStatus === 404 && /session not found|sess[ãa]o n[ãa]o encontrada/i.test(String(erroDetalhes))) {
            try {
              await base44.asServiceRole.entities.WhatsappConnection.update(conexaoDapi.id, {
                status: 'desconectado',
                last_error_at: new Date().toISOString(),
                last_error_message: 'Sessão não existe mais na D-API (reconecte este número)',
              });
            } catch (connErr) {
              console.error('⚠️ Erro ao marcar conexão como desconectada:', connErr.message);
            }
          }

          // Sessão offline/bloqueada na D-API: a mensagem não sai até reconectar o
          // número. Atualiza o status do canal e devolve um motivo claro ao atendente.
          const detalheCompleto = `${erroDetalhes} ${JSON.stringify(serviceResult?.data || {})}`;
          const sessaoOffline = /sess[ãa]o offline|session not connected|sess[ãa]o desconectada|disconnected|desconectada do whatsapp/i.test(detalheCompleto);
          if (sessaoOffline) {
            try {
              await base44.asServiceRole.entities.WhatsappConnection.update(conexaoDapi.id, {
                status: 'desconectado',
                last_error_at: new Date().toISOString(),
                last_error_message: 'Sessão offline na D-API (reconecte este número)',
              });
            } catch (connErr) {
              console.error('⚠️ Erro ao marcar conexão como desconectada:', connErr.message);
            }
          }

          // Retornar erro claro para o frontend
          let errorMsg = 'Erro ao enviar mensagem via D-API';
          if (sessaoOffline) {
            errorMsg = `O canal "${conexaoDapi.nome || conexaoDapi.session_id}" está desconectado do WhatsApp. Reconecte o número em Configurações > WhatsApp e tente novamente.`;
          } else if (httpStatus === 400) {
            errorMsg = `Erro 400: Verifique sessionId, número e texto. ${erroDetalhes}`;
          } else if (httpStatus === 401) {
            errorMsg = `Erro 401: API Key inválida ou expirada. ${erroDetalhes}`;
          } else if (httpStatus === 404) {
            errorMsg = `Este canal não existe mais na D-API (sessão "${conexaoDapi.session_id}"). Reconecte o número em Configurações > WhatsApp ou escolha outro canal no seletor do bate-papo. Detalhe: ${erroDetalhes}`;
          }

          return Response.json({
            error: errorMsg,
            details: erroDetalhes,
            httpStatus,
            traceId,
            success: false
          }, { status: 400 });
        }

        // Sucesso no envio D-API
        const messageIdDapi = serviceResult?.data?.data?.messageId || serviceResult?.data?.messageId || `dapi_${Date.now()}`;

        confirmacaoDapi = { whatsapp_id: messageIdDapi, message_id: null };
        console.log('✅ Mensagem D-API enviada com sucesso:', {
          messageId: messageIdDapi,
          responseTime,
          sessionId: conexaoDapi.session_id
        });

        // Log de auditoria, nome do atendente e gravações rodam em paralelo —
        // a confirmação ao atendente não espera cada escrita em sequência.
        const logPromise = base44.entities.WhatsappConnectionLog.create({
          empresa_id: empresaId,
          connection_id: conexaoDapi.id,
          event_type: 'message.sent',
          direction: 'outbound',
          payload_json: JSON.stringify({
            action: dapiAction,
            sessionId: conexaoDapi.session_id,
            phoneNumber: numeroDapi,
            text: textoEnviar,
            ...dapiActionParams
          }),
          response_json: JSON.stringify(serviceResult),
          error_message: null,
          response_time_ms: responseTime,
          created_at: new Date().toISOString()
        }).catch((logErr) => console.error('⚠️ Erro ao registrar log D-API:', logErr.message));

        // Salvar mensagem no banco
        const colaborador = await nomeAtendentePromise;
        const nomeAtendente = colaborador?.nome || colaborador?.nome_completo || user?.nome_perfil || user?.full_name || user?.email || 'Atendente';

        // Gravar a mensagem é o passo crítico. O log de auditoria e o resumo da lista de
        // conversas são secundários: se qualquer um deles falhar, o envio não pode voltar
        // como erro (a mensagem já saiu) nem deixar de ser gravado e sumir do Bate-Papo.
        // O eco pode chegar antes da resposta HTTP da D-API.
        const ecos = await base44.asServiceRole.entities.MensagemWhatsapp.filter({
          empresa_id: empresaId, conversa_id, whatsapp_message_id: messageIdDapi,
        }, '-created_date', 1);
        const dadosMensagemDapi = {
          conversa_id: conversa_id,
          empresa_id: empresaId,
          remetente: 'vendedor',
          usuario_id: user.id,
          usuario_nome: nomeAtendente,
          atendente_nome: nomeAtendente,
          tipo_conteudo: tipoConteudoDapi,
          texto: textoEnviar || (arquivo ? `📎 ${arquivo.nome}` : ''),
          arquivo_url: arquivoUrlPermanenteDapi || arquivoUrlDapi,
          arquivo_nome: arquivo?.nome || null,
          provider: 'dapi',
          download_status: 'nao_aplicavel',
          resposta_para_texto: resposta_para_texto || null,
          resposta_para_nome: resposta_para_nome || null,
          resposta_para_whatsapp_id: resposta_para_message_id || null,
          resposta_para_id: resposta_para_id || null,
          whatsapp_message_id: messageIdDapi,
          data_envio: new Date().toISOString(),
          status: 'enviada'
        };
        const novaMensagem = ecos?.[0]
          ? await base44.asServiceRole.entities.MensagemWhatsapp.update(ecos[0].id, {
              usuario_id: user.id, usuario_nome: nomeAtendente, atendente_nome: nomeAtendente,
              ...(arquivoUrlPermanenteDapi || arquivoUrlDapi ? {arquivo_url: arquivoUrlPermanenteDapi || arquivoUrlDapi} : {}),
            })
          : await base44.asServiceRole.entities.MensagemWhatsapp.create(dadosMensagemDapi);

        confirmacaoDapi.message_id = novaMensagem.id;

        // A conversa ALVO e a leitura do atendente precisam estar gravadas ANTES da
        // resposta: a lista e o contador são recarregados logo depois dela e não podem
        // ver o estado anterior (era isso que mantinha a conversa em "Esperando").
        // São duas escritas na própria conversa, nada de varredura.
        await Promise.all([
          base44.asServiceRole.entities.ConversaWhatsapp.update(conversa_id, {
            ...camposReaberturaConversa,
            ...camposResponsavel(nomeAtendente, colaborador?.id),
            ultima_mensagem: (textoEnviar || `📎 ${arquivo?.nome || 'arquivo'}`).substring(0, 200),
            data_ultima_mensagem: new Date().toISOString(),
            ia_atendendo: false, ia_aguardando_humano: false,
          ultimo_remetente: 'vendedor',
          }).catch((e) => console.error('⚠️ Erro ao atualizar resumo da conversa:', e.message)),
          marcarVistaDoAtendente(empresaId, novaMensagem.data_envio)
            .catch(e => console.error('⚠️ Erro ao registrar leitura do atendente:', e.message)),
        ]);

        // Passos acessórios (marcar as recebidas como lidas e o log de auditoria) não
        // seguram a resposta: a bolha "Enviando..." só sai quando ela chega.
        waitUntil(Promise.all([
          marcarRecebidasAteResposta(base44.asServiceRole.entities, empresaId, conversa_id, novaMensagem.data_envio)
            .catch(e => console.error('⚠️ Erro ao confirmar leitura após resposta D-API:', e.message)),
          logPromise,
        ]));

        // A D-API anexa a legenda ao próprio documento: a mensagem do arquivo chega
        // no WhatsApp com o texto junto do PDF (confirmado no histórico da API, que
        // registra o texto na própria mensagem do documento). Por isso NÃO se envia
        // mais um segundo balão de texto — era ele que duplicava a mensagem no
        // WhatsApp do cliente (documento + texto repetido logo abaixo).

        console.log('✅ Mensagem D-API salva:', novaMensagem.id);

        return Response.json({
          success: true,
          message_id: novaMensagem.id,
          whatsapp_id: messageIdDapi,
          provider: 'dapi',
          // Devolvido para a bolha já nascer com o player do áudio carregado.
          arquivo_url: novaMensagem.arquivo_url || null,
          conversa: resumoConversaEnvio(nomeAtendente, colaborador?.id),
        });

      } catch (serviceError) {
        // Uma falha de persistência após o aceite não desfaz o envio no WhatsApp.
        // Preservar o ID para reconciliar com o webhook, sem oferecer reenvio.
        if (confirmacaoDapi) {
          console.error('⚠️ D-API confirmou envio; sincronização CRM falhou:', serviceError.message);
          return Response.json({
            success: true,
            ...confirmacaoDapi,
            provider: 'dapi',
            sync_pending: !confirmacaoDapi.message_id,
            arquivo_url: arquivoUrlPermanenteDapi || arquivoUrlDapi || null,
          });
        }
        console.error('❌ Erro ao chamar whatsappService D-API:', serviceError.message);
        return Response.json({
          error: 'Erro ao enviar mensagem via D-API: ' + serviceError.message,
          success: false
        }, { status: 500 });
      }
    }

    // ── ENVIO VIA META/EVOLUTION (fluxo existente) ─────────────────────────
    console.log('🔌 Modo de envio:', usaMetaOficial ? '🟢 API Oficial Meta' : '🟣 Evolution API');

    // Formatar número
    const isGrupo = numero_cliente.includes('@g.us');
    const isLid = numero_cliente.startsWith('lid_') || numero_cliente.includes('@lid');
    let numeroFormatado;
    if (isGrupo) {
      numeroFormatado = numero_cliente;
    } else if (isLid) {
      // Contatos @lid: usar JID completo com @lid para a Evolution
      // Buscar whatsapp_id da conversa para obter o JID exato
      const lidNum = numero_cliente.replace('lid_', '').replace('@lid', '').replace(/\D/g, '');
      // Tentar buscar o whatsapp_id da conversa
      let whatsappJid = `${lidNum}@lid`;
      try {
        const conv = await base44.asServiceRole.entities.ConversaWhatsapp.get(conversa_id);
        if (conv?.whatsapp_id && conv.whatsapp_id.includes('@lid')) {
          whatsappJid = conv.whatsapp_id;
        }
      } catch (_) {}
      numeroFormatado = whatsappJid;
    } else {
      numeroFormatado = numero_cliente.replace(/\D/g, '');
    }
    console.log('📱 Número formatado:', numeroFormatado);

    if (!isGrupo && !isLid && numeroFormatado.length < 10) {
      return Response.json({ error: 'Número de telefone inválido', success: false }, { status: 400 });
    }

    let result;
    let messageIdEvolution = null;

    if (usaMetaOficial) {
      // ── ENVIO VIA API OFICIAL META ──────────────────────────────────────
      // Usar phone_number_id da CONVERSA (número específico que recebeu a msg) ou fallback da empresa
      const accessToken = accessTokenMeta;
      const phoneNumberId = phoneNumberIdMeta;
      const metaUrl = `https://graph.facebook.com/${metaApiVersion}/${phoneNumberId}/messages`;
      console.log('📤 Meta — phone_number_id:', phoneNumberId, '| origem conversa:', conversaDoBanco?.phone_number_id_meta ? 'conversa' : 'empresa');

      let metaPayload;

      if (arquivo && arquivo.base64) {
        const tipoOriginal = arquivo.tipo || 'application/octet-stream';
        let mediaType = 'document';

        if (tipoOriginal === 'image/webp') mediaType = 'sticker';
        else if (tipoOriginal.startsWith('image/')) mediaType = 'image';
        else if (tipoOriginal.startsWith('video/')) mediaType = 'video';
        else if (tipoOriginal.startsWith('audio/')) mediaType = 'audio';

        // Limpar base64 caso venha com prefixo data:
        const base64Limpo = String(arquivo.base64).includes(',')
          ? String(arquivo.base64).split(',').pop()
          : String(arquivo.base64);

        const binaryStr = atob(base64Limpo);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) {
          bytes[i] = binaryStr.charCodeAt(i);
        }

        let mimeType = tipoOriginal;
        let nomeArquivo = arquivo.nome || `arquivo_${Date.now()}`;

        if (mediaType === 'audio') {
          // Meta aceita: audio/aac, audio/mp4, audio/mpeg, audio/amr, audio/ogg (codecs=opus apenas)
          // O CRM grava em webm/ogg. Enviar como audio/ogg que é aceito pela Meta.
          // NÃO usar audio/webm pois a Meta rejeita.
          if (mimeType.includes('webm') || mimeType.includes('ogg') || mimeType === 'audio/opus') {
            mimeType = 'audio/ogg; codecs=opus';
          } else if (mimeType.includes('mp3') || mimeType.includes('mpeg')) {
            mimeType = 'audio/mpeg';
          } else if (mimeType.includes('mp4') || mimeType.includes('m4a') || mimeType.includes('aac')) {
            mimeType = 'audio/aac';
          } else {
            // Fallback seguro
            mimeType = 'audio/ogg; codecs=opus';
          }
          const ext = mimeType.includes('mpeg') ? 'mp3' : mimeType.includes('aac') ? 'aac' : 'ogg';
          nomeArquivo = nomeArquivo.replace(/\.[^.]+$/, '') + '.' + ext;
          console.log(`🎵 [META-UPLOAD-AUDIO] mimeType original=${tipoOriginal} → enviando como ${mimeType} | nome=${nomeArquivo}`);
        }

        // Montar FormData corretamente para Deno
        const uploadFormData = new FormData();
        uploadFormData.append('messaging_product', 'whatsapp');

        // Criar File (não Blob) para que o FormData funcione corretamente
        const file = new File([bytes], nomeArquivo, { type: mimeType });
        uploadFormData.append('file', file);

        const metaUploadUrl = `https://graph.facebook.com/${metaApiVersion}/${phoneNumberId}/media`;
        console.log('📤 Upload mídia Meta:', {
          mediaType,
          mimeType,
          nomeArquivo,
          tamanho: bytes.length,
          fileSize: file.size
        });

        const uploadResp = await fetch(metaUploadUrl, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${accessToken}` },
          body: uploadFormData,
        });

        const uploadText = await uploadResp.text();
        console.log('📥 Meta upload status:', uploadResp.status, uploadText.substring(0, 500));

        if (!uploadResp.ok) {
          return Response.json({ success: false, error: 'Falha ao fazer upload da mídia para a Meta', details: uploadText }, { status: 400 });
        }

        const uploadData = JSON.parse(uploadText);
        const mediaId = uploadData.id;

        if (!mediaId) {
          return Response.json({ success: false, error: 'Meta não retornou media_id no upload', details: uploadText }, { status: 400 });
        }

        const mediaObj = { id: mediaId };

        if (mediaType === 'image' || mediaType === 'video') {
          if (mensagem_texto?.trim()) mediaObj.caption = mensagem_texto.trim();
        }
        if (mediaType === 'document') {
          if (mensagem_texto?.trim()) mediaObj.caption = mensagem_texto.trim();
          mediaObj.filename = nomeArquivo;
        }
        if (mediaType === 'audio') {
          // Áudio não suporta caption na Meta
        }
        // Sticker na Meta não suporta caption e precisa ser image/webp

        metaPayload = {
          messaging_product: 'whatsapp',
          to: numeroFormatado,
          type: mediaType,
          [mediaType]: mediaObj
        };

        if (resposta_para_message_id) {
          metaPayload.context = { message_id: resposta_para_message_id };
        }

        console.log('📤 Payload Meta mídia:', JSON.stringify(metaPayload, null, 2));
      } else {
        metaPayload = {
          messaging_product: 'whatsapp',
          to: numeroFormatado,
          type: 'text',
          text: { body: mensagem_texto.trim() }
        };
        // Reply/quoted — adicionar context se tiver message_id da mensagem original
        if (resposta_para_message_id) {
          metaPayload.context = { message_id: resposta_para_message_id };
        }
      }

      console.log('📤 Enviando via API Oficial Meta...');
      console.log('📋 URL:', metaUrl);
      console.log('📋 Payload completo:', JSON.stringify(metaPayload, null, 2));

      const metaResp = await fetch(metaUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(metaPayload)
      });

      const metaText = await metaResp.text();
      console.log('📥 Status Meta:', metaResp.status);
      console.log('📥 Resposta completa:', metaText);

      if (!metaResp.ok) {
        let errMsg = 'Erro ao enviar via API Oficial Meta';
        try {
          const errData = JSON.parse(metaText);
          errMsg = errData.error?.message || errMsg;
        } catch (_) {}
        return Response.json({ error: errMsg, details: metaText, success: false }, { status: 400 });
      }

      const metaData = JSON.parse(metaText);
      result = { key: { id: metaData.messages?.[0]?.id }, messageId: metaData.messages?.[0]?.id };
      console.log('✅ Mensagem enviada via Meta:', result.key?.id);

    } else {
      // ── ENVIO VIA EVOLUTION API ─────────────────────────────────────────
      console.log('🔐 Verificando credenciais Evolution:');
      console.log('  - URL:', evolutionApiUrl ? '✅' : '❌');
      console.log('  - Key:', evolutionApiKey ? '✅' : '❌');
      console.log('  - Instance:', instanceName ? '✅' : '❌');

      if (!evolutionApiKey || !evolutionApiUrl || !instanceName) {
        return Response.json({
          error: 'Nenhuma API configurada. Configure a API Oficial Meta ou a Evolution API na página de Configuração WhatsApp'
        }, { status: 400 });
      }

      const baseUrl = evolutionApiUrl.replace(/\/$/, '');
      let endpoint, requestPayload;

      if (arquivo && arquivo.base64) {
        const tipo = arquivo.tipo || '';
        if (tipo === 'image/webp') {
          endpoint = `${baseUrl}/message/sendSticker/${instanceName}`;
          requestPayload = { number: numeroFormatado, sticker: arquivo.base64 };
        } else if (tipo.startsWith('image')) {
          endpoint = `${baseUrl}/message/sendMedia/${instanceName}`;
          requestPayload = { number: numeroFormatado, mediatype: 'image', media: arquivo.base64, fileName: arquivo.nome, caption: mensagem_texto || '' };
        } else if (tipo.startsWith('audio')) {
          endpoint = `${baseUrl}/message/sendWhatsAppAudio/${instanceName}`;
          // Evolution espera o base64 puro do áudio (sem prefixo data:) e encoding=true para converter
          requestPayload = { number: numeroFormatado, audio: arquivo.base64, encoding: true, delay: 1200 };
          // Reply/quoted — adicionar quoted se tiver message_id da mensagem original
          if (resposta_para_message_id) {
            requestPayload.quoted = { key: { id: resposta_para_message_id } };
          }
        } else if (tipo.startsWith('video')) {
          endpoint = `${baseUrl}/message/sendMedia/${instanceName}`;
          requestPayload = { number: numeroFormatado, mediatype: 'video', media: arquivo.base64, fileName: arquivo.nome, caption: mensagem_texto || '' };
        } else {
          endpoint = `${baseUrl}/message/sendMedia/${instanceName}`;
          requestPayload = { number: numeroFormatado, mediatype: 'document', media: arquivo.base64, fileName: arquivo.nome, caption: mensagem_texto || '' };
        }
      } else {
        endpoint = `${baseUrl}/message/sendText/${instanceName}`;
        requestPayload = { number: numeroFormatado, text: mensagem_texto.trim() };
        // Reply/quoted — adicionar quoted se tiver message_id da mensagem original
        if (resposta_para_message_id) {
          requestPayload.quoted = { key: { id: resposta_para_message_id } };
        }
      }

      console.log('🎯 Endpoint:', endpoint);
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': evolutionApiKey },
        body: JSON.stringify(requestPayload)
      });

      const responseText = await response.text();
      console.log('📥 Status Evolution:', response.status, responseText.substring(0, 300));

      if (!response.ok) {
        let mensagemErro = 'Erro ao enviar via WhatsApp';
        try {
          const errorData = JSON.parse(responseText);
          if (response.status === 401) {
            mensagemErro = `API Key inválida ou expirada para a instância "${instanceName}". Verifique a chave API na Configuração WhatsApp.`;
          } else if (errorData.response?.message) {
            const msg = Array.isArray(errorData.response.message) ? errorData.response.message[0] : errorData.response.message;
            if (msg && msg.exists === false) mensagemErro = `Número ${msg.number} não possui WhatsApp ativo`;
            else if (typeof msg === 'string') mensagemErro = msg;
          } else if (errorData.message) {
            mensagemErro = errorData.message;
          }
        } catch (_) {}
        console.error(`❌ Evolution ${response.status}: ${mensagemErro}`);
        // Retornar erro para o frontend mostrar ao usuário
        return Response.json({ error: mensagemErro, details: responseText, success: false }, { status: 400 });
      }

      try {
        result = JSON.parse(responseText);
      } catch (e) {
        result = { raw: responseText };
      }

      // Extrair message ID de diferentes formatos da Evolution
      // Tentar todos os campos conhecidos — incluindo nested structures
      messageIdEvolution =
        result.key?.id ||
        result.message?.key?.id ||
        result.message?.id ||
        result.messageId ||
        result.id ||
        result.messages?.[0]?.key?.id ||
        result.messages?.[0]?.id ||
        null;

      console.log('📍 Message ID extraído:', messageIdEvolution || 'NÃO ENCONTRADO');
      console.log('📋 Response completo:', JSON.stringify(result).substring(0, 800));
      console.log('✅ Enviado via Evolution');
    }

    // Garantir que a conversa existe
    console.log('📋 Verificando se conversa existe...');
    let conversa = null;
    try {
      conversa = await base44.asServiceRole.entities.ConversaWhatsapp.get(conversa_id);
      console.log('✅ Conversa encontrada:', conversa.id);
    } catch (e) {
      console.log('⚠️ Conversa não encontrada, criando nova...');

      // Se não existir, criar a conversa
      const empresaIdFinal = empresaId || payload.empresa_id;
      const telefoneLimpo = numeroFormatado.replace(/\D/g, '');

      conversa = await base44.asServiceRole.entities.ConversaWhatsapp.create({
        empresa_id: empresaIdFinal,
        cliente_telefone: telefoneLimpo,
        cliente_nome: payload.cliente_nome || telefoneLimpo,
        whatsapp_id: `conv_${Date.now()}`,
        status: 'ativa',
        ultima_mensagem: '',
        data_ultima_mensagem: new Date().toISOString(),
        tipo_conexao: 'empresa',
        canal_atendimento: usaMetaOficial ? 'meta_oficial' : 'evolution',
        canal_preferencial: usaMetaOficial ? 'meta_oficial' : 'evolution',
      });
      console.log('✅ Conversa criada:', conversa.id);
    }

    // Criar registro de mensagem no banco
    console.log('💾 Salvando mensagem no banco...');

    // Buscar nome real do colaborador (evita mostrar email ou nome do auth user)
    let nomeAtendente =
      user?.nome_perfil ||
      user?.full_name ||
      user?.name ||
      user?.email ||
      'Atendente';

    let colaboradorId;
    try {
      const colaboradores = await base44.asServiceRole.entities.Colaborador.filter({
        user_id: user.id
      }, '-created_date', 1);
      if (colaboradores?.length > 0) {
        colaboradorId = colaboradores[0].id;
        nomeAtendente =
          colaboradores[0].nome ||
          colaboradores[0].nome_completo ||
          colaboradores[0].full_name ||
          nomeAtendente;
      }
    } catch (e) {
      console.warn('⚠️ Não foi possível buscar nome do colaborador:', e.message);
    }

    const empresaIdFinal = empresaId || payload.empresa_id;

    // Determinar tipo de conteúdo
    let tipo_conteudo = 'texto';
    let arquivo_url_permanente = null;

    if (arquivo && arquivo.base64) {
      const tipo = arquivo.tipo || '';
      if (tipo === 'image/webp') tipo_conteudo = 'figurinha';
      else if (tipo.startsWith('image')) tipo_conteudo = 'imagem';
      else if (tipo.startsWith('audio')) tipo_conteudo = 'audio';
      else if (tipo.startsWith('video')) tipo_conteudo = 'video';
      else tipo_conteudo = (tipo.includes('pdf') || /\.pdf$/i.test(arquivo.nome || '')) ? 'pdf' : 'documento';

      // Upload para Base44 para URL permanente
      try {
        const binaryStr = atob(arquivo.base64);
        const bytes = new Uint8Array(binaryStr.length);
        for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
        const mimeUpload = arquivo.tipo || 'application/octet-stream';
        const nomeUpload = arquivo.nome || `arquivo_${Date.now()}`;
        const fileUpload = new File([bytes], nomeUpload, { type: mimeUpload });
        const uploadRes = await base44.integrations.Core.UploadFile({ file: fileUpload });
        if (uploadRes?.file_url) {
          arquivo_url_permanente = uploadRes.file_url;
          console.log('✅ Arquivo salvo permanentemente:', arquivo_url_permanente);
        }
      } catch (uploadErr) {
        console.error('⚠️ Erro ao fazer upload do arquivo:', uploadErr.message);
      }
    }

    let novaMensagem;
    try {
      const empresaIdParaSalvar = empresaIdFinal || conversa?.empresa_id;
      novaMensagem = await base44.asServiceRole.entities.MensagemWhatsapp.create({
        conversa_id: conversa_id,
        empresa_id: empresaIdParaSalvar,
        remetente: 'vendedor',
        usuario_id: user.id,
        usuario_nome: nomeAtendente,
        atendente_nome: nomeAtendente,
        tipo_conteudo: tipo_conteudo,
        texto: mensagem_texto || (arquivo ? `📎 ${arquivo.nome}` : ''),
        arquivo_url: arquivo_url_permanente,
        arquivo_nome: arquivo?.nome || null,
        arquivo_tamanho: 0,
        provider: usaMetaOficial ? 'whatsapp_meta' : 'evolution',
        download_status: 'nao_aplicavel',
        resposta_para_texto: resposta_para_texto || null,
        resposta_para_nome: resposta_para_nome || null,
        resposta_para_whatsapp_id: resposta_para_message_id || null,
        resposta_para_id: resposta_para_id || null,
        whatsapp_message_id: (usaMetaOficial ? null : messageIdEvolution) || result?.key?.id || result?.messageId || result?.id || `temp_${Date.now()}`,
        data_envio: new Date().toISOString(),
        status: 'enviada'
      });

      // Atualizar última mensagem da conversa mantendo o tipo_conexao correto
      // CRÍTICO: não alterar tipo_conexao aqui — ele só deve mudar via ação manual do usuário
      // A conversa ALVO e a leitura do atendente são gravadas ANTES da resposta: a
      // lista e o contador recarregam logo depois dela e não podem ver o estado anterior.
      await Promise.all([
        base44.asServiceRole.entities.ConversaWhatsapp.update(conversa_id, {
          ...camposReaberturaConversa,
          ...camposResponsavel(nomeAtendente, colaboradorId),
          ultima_mensagem: (mensagem_texto || `📎 ${arquivo?.nome || 'arquivo'}`).substring(0, 200),
          data_ultima_mensagem: new Date().toISOString(),
          ia_atendendo: false, ia_aguardando_humano: false,
          ultimo_remetente: 'vendedor',
        }).catch(e => console.error('⚠️ Erro ao atualizar resumo da conversa:', e.message)),
        marcarVistaDoAtendente(novaMensagem.empresa_id, novaMensagem.data_envio)
          .catch(e => console.error('⚠️ Erro ao registrar leitura do atendente:', e.message)),
      ]);

      // Passo acessório (marcar as recebidas como lidas) segue depois da resposta.
      waitUntil(marcarRecebidasAteResposta(base44.asServiceRole.entities, novaMensagem.empresa_id, conversa_id, novaMensagem.data_envio)
        .catch(e => console.error('⚠️ Erro ao confirmar leitura após resposta:', e.message)));

      console.log('✅ Mensagem salva:', novaMensagem.id);

      console.log('='.repeat(80));
      console.log('✅ SUCESSO!');
      console.log('='.repeat(80));

      return Response.json({
        success: true,
        message_id: novaMensagem.id,
        whatsapp_id: result.key?.id || result.messageId || result.id,
        conversa: resumoConversaEnvio(nomeAtendente, colaboradorId),
      });
    } catch (dbError) {
      // Se salvou no banco, retornar sucesso mesmo com erro
      console.error('⚠️ Erro ao salvar mensagem no banco:', dbError.message);
      return Response.json({
        success: true,
        message_id: 'saved_but_error_logged',
        error_detail: dbError.message
      });
    }
  } catch (error) {
    console.log('='.repeat(80));
    console.log('❌ ERRO CRÍTICO');
    console.log('Mensagem:', error.message);
    console.log('Stack:', error.stack);
    console.log('='.repeat(80));

    return Response.json({
      success: false,
      error: error.message,
      details: error.stack
    }, { status: 500 });
  }
});