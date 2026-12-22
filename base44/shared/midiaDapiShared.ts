// Baixa uma mídia da D-API (media.d-api.cloud) e grava uma cópia permanente
// no storage do CRM. Logo após o webhook, a URL pode ainda não estar pronta na
// D-API; por isso tenta algumas vezes antes de desistir.

const EXT_MAP: Record<string, string> = {
  jpeg: 'jpg', mpeg: 'mp3', 'x-m4a': 'm4a', ogg: 'ogg', webm: 'webm',
  mp4: 'mp4', png: 'png', gif: 'gif', webp: 'webp', pdf: 'pdf',
};

export async function baixarMidiaDapiParaStorage({
  base44, mensagemId, url, mimeTypePadrao,
}: {
  base44: any; mensagemId: string; url: string; mimeTypePadrao?: string;
}): Promise<string | null> {
  if (!mensagemId || !url || !/^https?:\/\//i.test(url)) return null;

  const esperas = [0, 1500, 4000, 8000];
  let ultimoErro = '';

  for (const espera of esperas) {
    if (espera) await new Promise((r) => setTimeout(r, espera));
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Base44-WhatsApp-CRM' } });
      if (!res.ok) { ultimoErro = `HTTP ${res.status}`; continue; }

      const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const mimeType = ct && ct !== 'application/octet-stream' && !ct.startsWith('text/')
        ? ct
        : (mimeTypePadrao || 'application/octet-stream');

      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length < 500) { ultimoErro = `arquivo vazio (${bytes.length} bytes)`; continue; }

      const extRaw = mimeType.split('/')[1]?.split(';')[0] || 'bin';
      const ext = EXT_MAP[extRaw] || extRaw;
      const file = new File([bytes], `media_${mensagemId}.${ext}`, { type: mimeType });

      const upload = await base44.asServiceRole.integrations.Core.UploadPublicFile({ file });
      if (!upload?.file_url) { ultimoErro = 'upload sem URL'; continue; }

      await base44.asServiceRole.entities.MensagemWhatsapp.update(mensagemId, {
        arquivo_url: upload.file_url,
        mime_type: mimeType,
        download_status: 'baixado',
      });
      console.log(`✅ Auto-download D-API OK: ${upload.file_url}`);
      return upload.file_url;
    } catch (e: any) {
      ultimoErro = e?.message || String(e);
    }
  }

  console.warn(`⚠️ Auto-download D-API falhou para ${mensagemId}: ${ultimoErro}`);
  return null;
}