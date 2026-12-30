import { useCallback, useEffect, useMemo, useRef } from 'react';
import { base44 } from '@/api/base44Client';
import { criarFilaContadores } from './filaContadores';
import { envioWhatsappEmCurso, aoMudarAtividadeEnvio } from './atividadeEnvioWhatsapp';
import { aplicarContagemServidor, contagemCobreResumo } from './indicadoresConversa';

const assinatura = c => [c?.data_ultima_mensagem,c?.ultimo_remetente,c?.status,c?.resolucao_ligacao_ate].join('|');

export function useContadoresNaoLidas({empresaId,user,conversas,conversaIdsKey,revisaoLeitura,crmEmFoco,versoesLeitura,aoAtualizar}) {
  const escopo = useMemo(()=>empresaId && user?.id ? [empresaId,user.id,user.colaborador_id,user.perfil,user.whatsapp_permissoes_json||user.data?.whatsapp_permissoes_json||''].join('|') : null,
    [empresaId,user?.id,user?.colaborador_id,user?.perfil,user?.whatsapp_permissoes_json,user?.data?.whatsapp_permissoes_json]);
  const listaRef = useRef(conversas); listaRef.current = conversas;
  const controlador = useRef(null);
  const priorizar=useCallback((id,recebidaEm)=>{if(id) controlador.current?.priorizar([id],recebidaEm);},[]);

  useEffect(()=>{
    if (!escopo) return;
    aoAtualizar({naoVisualizadas:{},pendentes:{}});
    let ativo=true;
    const vistos=new Map(), recebimentos=new Map();
    const listaPorId=()=>new Map((listaRef.current||[]).map(c=>[c.id,c]));
    const fila=criarFilaContadores({
      visivel:()=>document.visibilityState!=='hidden' && !envioWhatsappEmCurso(),
      consultar:async ids=>{
        const porId=listaPorId();
        const versoes=new Map(ids.map(id=>[id,versoesLeitura.current.get(id)]));
        const {data}=await base44.functions.invoke('contarNaoLidasBatePapo',{empresa_id:empresaId,conversa_ids:ids});
        if(!data || data.error || !data.nao_visualizadas || !data.pendente_resposta) throw new Error('Contagem indisponível');
        return {data,porId,versoes};
      },
      receber:({data,porId,versoes},ids,eAtual)=>{
        const atuais=listaPorId();
        const falhas=new Set(data.incompletos||[]);
        const validos=[];
        for(const id of ids){
          if(!atuais.has(id)||!eAtual(id)) continue;
          if(versoes.get(id)!==versoesLeitura.current.get(id)||assinatura(atuais.get(id))!==assinatura(porId.get(id))){falhas.add(id);continue;}
          if(Number.isFinite(data.nao_visualizadas[id])&&Number.isFinite(data.pendente_resposta[id])) {
            const ref=data.referencias?.[id];
            const t=v=>Date.parse(v||'')||0;
            const recebeuDepois=ref && t(recebimentos.get(id))>Math.max(t(ref.ultima_cliente),t(ref.vista_ate),t(ref.ultima_humana),t(ref.resolucao_ate));
            if(!contagemCobreResumo(atuais.get(id),ref) || (atuais.get(id).status!=='encerrada' && recebeuDepois)) falhas.add(id);
            else validos.push(id);
          }
        }
        if(validos.length) aoAtualizar(prev=>{
          let novo=prev;
          const lista=listaPorId();
          for(const id of validos){
            if(!ativo||!eAtual(id)||!lista.has(id)||versoes.get(id)!==versoesLeitura.current.get(id)||assinatura(lista.get(id))!==assinatura(porId.get(id))) continue;
            novo=aplicarContagemServidor(novo,lista.get(id),data.nao_visualizadas[id],data.pendente_resposta[id],data.referencias?.[id]);
          }
          return novo;
        });
        return [...falhas].filter(id=>atuais.has(id)&&eAtual(id));
      }
    });
    const atualizar=(todos=false)=>{
      const lista=listaRef.current||[], novas=[], antigas=[];
      for(const [indice,c] of lista.entries()){
        if(!c.id)continue;
        const anterior=vistos.get(c.id), atual=assinatura(c);
        if(anterior!==atual){
          vistos.set(c.id,atual);
          if(anterior!==undefined || indice<12) novas.push(c.id);
          else antigas.push(c.id);
        } else if(todos) antigas.push(c.id);
      }
      fila.adicionar(novas,true);fila.adicionar(antigas);
    };
    controlador.current={atualizar,priorizar:(ids,recebidaEm)=>{
      const lista=listaPorId(), permitidos=ids.filter(id=>lista.has(id));
      for(const id of permitidos) if(recebidaEm && Date.parse(recebidaEm)>(Date.parse(recebimentos.get(id)||'')||0)) recebimentos.set(id,recebidaEm);
      fila.adicionar(permitidos,true);
    }};
    atualizar(true);
    const intervalo=setInterval(()=>atualizar(true),120000);
    const sairAtividade=aoMudarAtividadeEnvio(()=>{if(!envioWhatsappEmCurso())fila.retomar();});
    const voltar=()=>{if(document.visibilityState==='visible'){fila.retomar();atualizar(true);}};
    document.addEventListener('visibilitychange',voltar);
    return ()=>{ativo=false;sairAtividade();fila.parar();clearInterval(intervalo);document.removeEventListener('visibilitychange',voltar);controlador.current=null;};
  },[escopo,empresaId,aoAtualizar,versoesLeitura]);

  useEffect(()=>{controlador.current?.atualizar();},[conversaIdsKey]);
  useEffect(()=>{if(crmEmFoco) controlador.current?.priorizar((listaRef.current||[]).slice(0,12).map(c=>c.id));},[revisaoLeitura,crmEmFoco]);
  return priorizar;
}
