// Duas filas independentes: novidades nunca esperam a varredura do histórico.
export function criarFilaContadores({consultar, receber, visivel, agora=Date.now, agendar=setTimeout, cancelar=clearTimeout}) {
  const fila=new Map(), emVoo=new Map(), ultima=new Map();
  const canais={urgente:{limite:12,espera:75},normal:{limite:120,espera:180}};
  let ativo=true, sequencia=0;
  function programar(nome) {
    const canal=canais[nome];
    if(!ativo || canal.rodando || !visivel()) return;
    const itens=[...fila.values()].filter(x=>x.canal===nome && (nome==='urgente' || !emVoo.has(x.id)));
    if(!itens.length) return;
    const prazo=Math.max(agora()+canal.espera,Math.min(...itens.map(x=>x.ate)));
    if(canal.timer && canal.prazo<=prazo) return;
    cancelar(canal.timer); canal.prazo=prazo;
    canal.timer=agendar(()=>{canal.timer=null; executar(nome);},Math.max(0,prazo-agora()));
  }
  function retomar(){programar('urgente');programar('normal');}
  function adicionar(ids,urgente=false) {
    for(const id of ids) {
      if(!id) continue;
      const anterior=fila.get(id);
      if(!urgente && (anterior || emVoo.has(id))) continue;
      if(urgente && anterior?.canal==='urgente' && anterior.ate<=agora()) continue;
      fila.set(id,{id,canal:urgente?'urgente':'normal',ate:agora(),tentativa:0});
    }
    retomar();
  }
  async function executar(nome){
    const canal=canais[nome];
    if(!ativo || canal.rodando || !visivel()) return;
    const itens=[...fila.values()].filter(x=>x.canal===nome && x.ate<=agora() && (nome==='urgente'||!emVoo.has(x.id))).sort((a,b)=>a.tentativa-b.tentativa).slice(0,canal.limite);
    if(!itens.length){programar(nome);return;}
    canal.rodando=true;
    const rodada=++sequencia;
    for(const x of itens){fila.delete(x.id);ultima.set(x.id,rodada);emVoo.set(x.id,rodada);}
    const ids=itens.map(x=>x.id);
    let falhas=[];
    try {
      const resultado=await consultar(ids);
      if(ativo) falhas=receber(resultado,ids,id=>ultima.get(id)===rodada)||[];
    } catch {falhas=ids;}
    finally {
      for(const x of itens){
        if(emVoo.get(x.id)===rodada) emVoo.delete(x.id);
        if(ativo && falhas.includes(x.id) && ultima.get(x.id)===rodada && !fila.has(x.id)){
          const tentativa=x.tentativa+1;
          // Um lote histórico indisponível fica na fila histórica. Dividi-lo
          // em dezenas de chamadas urgentes agrava a saturação da API.
          const espera=nome==='normal'?Math.min(120000,15000*2**Math.min(tentativa,3)):Math.min(30000,500*2**Math.min(tentativa,6));
          fila.set(x.id,{...x,canal:nome,tentativa,ate:agora()+espera});
        }
      }
      canal.rodando=false;retomar();
    }
  }
  return {adicionar,retomar,parar(){ativo=false;for(const c of Object.values(canais))cancelar(c.timer);fila.clear();}};
}
