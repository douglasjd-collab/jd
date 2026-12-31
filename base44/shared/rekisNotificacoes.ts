export const EMPRESA_REKIS='699696c2c9f5bffc2e67402b';
export const CONEXAO_REKIS='6afe4455300e325d0579fdd4';
export async function conexaoInterna(db:any) {
  const c=await db.WhatsappConnection.get(CONEXAO_REKIS);
  if(c?.id!==CONEXAO_REKIS||c.empresa_id!==EMPRESA_REKIS||c.provider_type!=='dapi'||c.is_active!==true||c.status!=='conectado'||!c.session_id)throw new Error('Instância J D Promotora indisponível');
  return c;
}
export function telefoneInterno(v:any){let n=String(v||'').replace(/\D/g,'');if(n.length===10||n.length===11)n='55'+n;return /^55\d{10,11}$/.test(n)?n:'';}
export const idConfirmacao=(r:any)=>r?.success&&r?.data?.success!==false?(r.data?.data?.messageId||r.data?.messageId||null):null;
