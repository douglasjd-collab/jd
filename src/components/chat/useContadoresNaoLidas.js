import { useEffect, useMemo, useRef } from 'react';
import { base44 } from '@/api/base44Client';

const mapaValido = mapa => mapa && typeof mapa === 'object' && !Array.isArray(mapa);
const assinatura = c => [c?.data_ultima_mensagem,c?.ultimo_remetente,c?.status,c?.resolucao_ligacao_ate].join('|');

export function useContadoresNaoLidas({empresaId,user,conversas,conversaIdsKey,revisaoLeitura,crmEmFoco,versoesLeitura,aoAtualizar}) {
  const escopo = useMemo(()=>empresaId && user?.id ? [empresaId,user.id,user.colaborador_id,user.perfil,user.whatsapp_permissoes_json||user.data?.whatsapp_permissoes_json||''].join('|') : null,
    [empresaId,user?.id,user?.colaborador_id,user?.perfil,user?.whatsapp_permissoes_json,user?.data?.whatsapp_permissoes_json]);
  const listaRef = useRef(conversas); listaRef.current = conversas;
  const controlador = useRef(null);

  useEffect(()=>{
    if (!escopo) return;
    aoAtualizar({naoVisualizadas:{},pendentes:{}});
    let ativo = true, rodando = false, timer;
    const pendentes = new Set(), vistos = new Map();
    const agendar = () => {
      if (!ativo || rodando || document.visibilityState === 'hidden') return;
      clearTimeout(timer);
      timer = setTimeout(executar,180);
    };
    const atualizar = (todos = false) => {
      const lista = listaRef.current || [];
      for (const c of lista) if (c.id && (todos || vistos.get(c.id) !== assinatura(c))) {
        pendentes.add(c.id); vistos.set(c.id,assinatura(c));
      }
      agendar();
    };
    const executar = async () => {
      if (!ativo || rodando || document.visibilityState === 'hidden') return;
      rodando = true;
      try {
        let primeiro = true;
        while (ativo && pendentes.size && document.visibilityState !== 'hidden') {
          // A primeira leva privilegia os contatos mais recentes; demais em lotes.
          const ids = [...pendentes].slice(0,primeiro?40:200); primeiro=false;
          ids.forEach(id=>pendentes.delete(id));
          const porId = new Map((listaRef.current||[]).map(c=>[c.id,c]));
          const versoes = new Map(ids.map(id=>[id,versoesLeitura.current.get(id)]));
          let data;
          try {({data}=await base44.functions.invoke('contarNaoLidasBatePapo',{empresa_id:empresaId,conversa_ids:ids}));}
          catch {continue;}
          if (!ativo) break;
          aoAtualizar(prev=>{
            const novo = {naoVisualizadas:{...prev.naoVisualizadas},pendentes:{...prev.pendentes}};
            const atuais = new Map((listaRef.current||[]).map(c=>[c.id,c]));
            for (const id of ids) {
              if (!atuais.has(id) || versoes.get(id)!==versoesLeitura.current.get(id) ||
                  assinatura(atuais.get(id))!==assinatura(porId.get(id))) continue;
              const v = data?.nao_visualizadas?.[id], p = data?.pendente_resposta?.[id];
              if (mapaValido(data?.nao_visualizadas) && Number.isFinite(v)) novo.naoVisualizadas[id]=Math.max(0,v);
              if (mapaValido(data?.pendente_resposta) && Number.isFinite(p)) {
                const c=atuais.get(id);
                novo.pendentes[id]={...novo.pendentes[id],quantidade:Math.max(0,p),data:c.data_ultima_mensagem,remetente:c.ultimo_remetente};
              }
            }
            return novo;
          });
        }
      } finally {rodando=false;if(ativo && pendentes.size) agendar();}
    };
    controlador.current={atualizar,priorizar(ids){for(const id of ids) if(id) pendentes.add(id);agendar();}};
    atualizar(true);
    const intervalo=setInterval(()=>atualizar(true),60000);
    const voltar=()=>{if(document.visibilityState==='visible') atualizar(true);};
    document.addEventListener('visibilitychange',voltar);
    return ()=>{ativo=false;clearTimeout(timer);clearInterval(intervalo);document.removeEventListener('visibilitychange',voltar);controlador.current=null;};
  },[escopo,empresaId,aoAtualizar,versoesLeitura]);

  useEffect(()=>{controlador.current?.atualizar();},[conversaIdsKey]);
  useEffect(()=>{if(crmEmFoco) controlador.current?.priorizar((listaRef.current||[]).slice(0,40).map(c=>c.id));},[revisaoLeitura,crmEmFoco]);
}
