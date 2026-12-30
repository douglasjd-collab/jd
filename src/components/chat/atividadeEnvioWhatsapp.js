// As consultas de fundo cedem lugar ao envio, inclusive durante uma validação
// temporariamente indisponível. Não limita os envios nem altera permissões.
let ativos=0;
const ouvintes=new Set();
export function envioWhatsappEmCurso(){return ativos>0;}
export function aoMudarAtividadeEnvio(fn){ouvintes.add(fn);return ()=>ouvintes.delete(fn);}
function avisar(){for(const fn of ouvintes){try{fn();}catch{ /* observador opcional */ }}}
export function iniciarAtividadeEnvio(){
  ativos++;
  if(ativos===1)avisar();
  let terminou=false;
  return ()=>{if(terminou)return;terminou=true;ativos=Math.max(0,ativos-1);if(!ativos)avisar();};
}
