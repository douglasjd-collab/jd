import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { carregarConversaAutorizada } from '../../shared/acessoWhatsappShared.ts';
import { ehChamadaRecebida, sincronizarAlertaAtendimento } from '../../shared/atendimentoAlertaShared.ts';

export default async function(req: Request): Promise<Response> {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch(() => null);
    if (!user?.id) return Response.json({error: 'Não autenticado'}, {status:401});
    const { conversa_id, nota_id } = await req.json().catch(() => ({}));
    if (!conversa_id || !nota_id) return Response.json({error:'Conversa e anotação obrigatórias'}, {status:400});
    const acesso = await carregarConversaAutorizada({base44,user,conversaId:conversa_id,consultarCanalDireto:true});
    if ('erro' in acesso) return Response.json({error:acesso.erro},{status:acesso.status});
    const conversa = acesso.conversa;
    if (conversa.status !== 'ativa') return Response.json({error:'Conversa não está ativa'},{status:409});
    const db = base44.asServiceRole.entities;
    const nota = await base44.entities.NotaConversa.get(nota_id);
    if (!nota || nota.conversa_id !== conversa.id || nota.empresa_id !== conversa.empresa_id ||
        nota.visibilidade !== 'interna' || !nota.mensagem_referencia_id ||
        (nota.created_by_id !== user.id && nota.created_by !== user.email)) {
      return Response.json({error:'Use uma anotação interna própria vinculada à ligação'},{status:403});
    }
    const mensagem = await db.MensagemWhatsapp.get(nota.mensagem_referencia_id);
    if (!mensagem || mensagem.conversa_id !== conversa.id || mensagem.empresa_id !== conversa.empresa_id ||
        !ehChamadaRecebida(mensagem) || !Number.isFinite(Date.parse(mensagem.data_envio))) {
      return Response.json({error:'A referência não é uma ligação recebida desta conversa'},{status:400});
    }
    const ate = new Date(mensagem.data_envio).toISOString();
    // Corte monotônico: uma resolução antiga não apaga mensagens posteriores,
    // nem retrocede uma resolução mais recente de outro atendente.
    await db.ConversaWhatsapp.updateMany({id:conversa.id,empresa_id:conversa.empresa_id,status:'ativa',
      $or:[{resolucao_ligacao_ate:{$exists:false}},{resolucao_ligacao_ate:null},{resolucao_ligacao_ate:''},{resolucao_ligacao_ate:{$lt:ate}}]},
      {$set:{resolucao_ligacao_ate:ate,resolucao_ligacao_nota_id:nota.id}});
    const atual = await db.ConversaWhatsapp.get(conversa.id);
    if (!atual.resolucao_ligacao_ate || Date.parse(atual.resolucao_ligacao_ate) < Date.parse(ate)) return Response.json({error:'Não foi possível registrar a resolução. Tente novamente.'},{status:409});
    let pendente: boolean | null = null;
    try {
      const [registro] = await db.AtendimentoAlerta.filter({empresa_id:conversa.empresa_id,conversa_id:conversa.id},'-updated_date',1);
      const salvo = await sincronizarAlertaAtendimento({db,conversa:atual,registro:registro||null});
      pendente = !!salvo?.aguardando_desde;
    } catch (e) { console.warn('Resolução gravada; alerta será reconciliado:', e?.message); }
    return Response.json({success:true, conversa_id:conversa.id, resolucao_ligacao_ate:atual.resolucao_ligacao_ate, pendente});
  } catch (error) {
    return Response.json({error:error?.message || 'Falha ao resolver ligação'},{status:500});
  }
}
