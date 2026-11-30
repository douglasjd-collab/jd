import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import React, { useEffect, useState, useRef } from 'react';
import { Plus, FileText, Loader2, Download, FileAudio, Mic, X, Maximize2, Trash2, MoreVertical, Reply, Share2, Forward, Copy, Pin, Pencil, Check, ArrowUpRight, Smile } from 'lucide-react';
import VideoMensagem from './VideoMensagem';
import ImagemZoom from './ImagemZoom';
import PdfMensagemDialog from '@/components/chat/PdfMensagemDialog';
import FilaEnvioBadge from './FilaEnvioBadge';
import ReacaoRapidaBar from './ReacaoRapidaBar';
import { renderTextWithLinks } from '@/components/utils/renderTextWithLinks';
import { resolverTipoConteudo } from './tipoMidiaMensagem';
import { baixarArquivo } from './baixarArquivo';
import { nomeArquivoEfetivo } from './nomeArquivoEfetivo';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

// Cache em memória de URLs resolvidas e solicitações em andamento por mensagem.
// Não armazena bytes de áudio nem URLs privadas em localStorage.
const audioUrlsResolvidas = new Map();
const audioBuscasPendentes = new Map();
const MAX_AUDIO_URLS = 300;
// Downloads de mídia em paralelo: antes iam um por vez, com pausa entre eles,
// e um histórico com vários áudios levava minutos para carregar o último.
const MAX_MIDIA_PARALELO = 4;
let midiasAtivas = 0;
const esperaVagaMidia = [];
function comVagaMidia(tarefa) {
  return new Promise((resolve, reject) => {
    const executar = () => {
      midiasAtivas += 1;
      tarefa().then(resolve, reject).finally(() => {
        midiasAtivas -= 1;
        const proxima = esperaVagaMidia.pop(); // as mais recentes (visíveis) primeiro
        if (proxima) proxima();
      });
    };
    if (midiasAtivas < MAX_MIDIA_PARALELO) executar();
    else esperaVagaMidia.push(executar);
  });
}
const falhasMidia = new Map();
function solicitarMidia(key, payload) {
  const pendente = audioBuscasPendentes.get(key);
  if (pendente) return pendente;
  const falha = falhasMidia.get(key);
  if (falha && Date.now() - falha.em < 15000) return Promise.reject(falha.erro);
  const requisicao = comVagaMidia(async () => {
    try {
      const resposta = await base44.functions.invoke('baixarMidiaWhatsApp', payload);
      if (!resposta?.data?.arquivo_url) throw new Error(resposta?.data?.error || 'Áudio indisponível');
      falhasMidia.delete(key);
      return resposta;
    } catch (erro) {
      falhasMidia.set(key, { em: Date.now(), erro });
      if (falhasMidia.size > MAX_AUDIO_URLS) falhasMidia.delete(falhasMidia.keys().next().value);
      throw erro;
    }
  });
  audioBuscasPendentes.set(key, requisicao);
  requisicao.finally(() => {
    if (audioBuscasPendentes.get(key) === requisicao) audioBuscasPendentes.delete(key);
  }).catch(() => {});
  return requisicao;
}
const tipoConteudoSeguroKey = (user, conversaId, mensagemId) => JSON.stringify([user?.id || '', conversaId || '', mensagemId || '']);
function guardarAudioUrl(key, url) {
  if (!key || !url) return;
  audioUrlsResolvidas.delete(key);
  audioUrlsResolvidas.set(key, url);
  if (audioUrlsResolvidas.size > MAX_AUDIO_URLS) audioUrlsResolvidas.delete(audioUrlsResolvidas.keys().next().value);
}

export default function MensagemItem({ onAdicionarNota = null, mensagem, conversaId, conversa = null, isGrupo = false, onResponder, user = null, onEditarReenviar = null, onSelecionarOpcaoLista = null, modoSelecao = false, selecionada = false, onToggleSelecao = null, onEncaminhar = null, onEditar = null, onReenviarEnvio = null, onCancelarEnvio = null, onReagir = null }) {
  // Corrige URLs com espaços não codificados (ex: pastas "CRM JD"), que quebram <img>/<audio>/<video>
  const sanitizeUrl = (url) => (typeof url === 'string' ? url.replace(/ /g, '%20') : url);

  // Não auto-carregar arquivos .enc (criptografados do WhatsApp — causam download indesejado no browser)
  const isUrlValida = (url, downloadStatus = null) => {
    if (!url) return false;
    if (typeof url !== 'string') return false;

    // Áudios enviados podem permanecer em data URL após o envio bem-sucedido.
    // Somente mídia base64 é aceita aqui; HTML e outros esquemas continuam bloqueados.
    if (/^data:(audio|image|video)\/[a-z0-9.+-]+(?:;[^,]*)?;base64,[a-z0-9+/=\s]+$/i.test(url)) return true;

    // Bloquear URLs temporárias/privadas do WhatsApp/Meta (expiram rapidamente)
    if (url.includes('pps.whatsapp.net')) return false;
    if (url.includes('mmg.whatsapp.net')) return false;
    if (url.includes('lookaside.fbsbx.com')) return false;
    if (url.includes('.enc')) return false;
    if (/^\d+$/.test(url.trim())) return false;
    if (!url.startsWith('http')) return false;
    if (url.includes('/media/') && !url.includes('base44') && !url.includes('supabase') && !url.includes('amazonaws')) return false;

    // URLs do nosso storage com download_status "pendente" = upload incompleto/corrompido
    if (downloadStatus === 'pendente') return false;

    // Um download concluído pode ter URL sem extensão; o backend já validou o arquivo.
    // Sem confirmação do download, manter a proteção contra URLs truncadas.
    if (downloadStatus !== 'baixado' && url.includes('base44.app/api/apps') && url.includes('/files/')) {
      const nomeArquivo = url.split('?')[0].split('/').pop();
      if (!/\.[a-zA-Z0-9]{2,5}$/.test(nomeArquivo)) return false;
    }

    return url.includes('base44') || url.includes('supabase') || url.includes('amazonaws') || url.startsWith('https://');
  };
  // Pacote de figurinhas (.was) enviado direto pelo celular = arquivo ZIP, nunca exibível como imagem
  const isPacoteFigurinha = (url) => typeof url === 'string' && url.toLowerCase().endsWith('.was');
  const recuperacaoAudioRef = useRef(false);
  const urlFalhouRef = useRef(null); // rastrear URL que deu erro para não re-setar
  const audioKey = tipoConteudoSeguroKey(user, conversaId || mensagem.conversa_id, mensagem.id);
  const [mediaUrl, setMediaUrl] = useState(() => {
    const salva = audioUrlsResolvidas.get(audioKey);
    if (salva && resolverTipoConteudo(mensagem) === 'audio') return salva;
    if (resolverTipoConteudo(mensagem) === 'audio' && !/^(data:|https:\/\/[^/]*(?:base44|supabase|amazonaws))/.test(mensagem.arquivo_url || '')) return null;
    return isUrlValida(mensagem.arquivo_url, mensagem.download_status) && !isPacoteFigurinha(mensagem.arquivo_url) ? sanitizeUrl(mensagem.arquivo_url) : null;
  });
  const [loadingMedia, setLoadingMedia] = useState(false);
  // Texto gerado pelo webhook para mídia (ex: "📎 audio_123.mp3") não é transcrição.
  const textoEhNomeArquivoMidia = (texto) => !texto || /^📎\s+\S+$/.test(String(texto).trim());
  const [transcricao, setTranscricao] = useState(
    mensagem.tipo_conteudo === 'audio' && mensagem.texto && mensagem.texto !== 'Áudio' && !textoEhNomeArquivoMidia(mensagem.texto)
      ? mensagem.texto : null
  );
  const [transcrevendo, setTranscrevendo] = useState(false);
  const [pdfAberto, setPdfAberto] = useState(false);
  const [baixandoPdf, setBaixandoPdf] = useState(false);
  const [erroPdf, setErroPdf] = useState('');
  const [imagemAberta, setImagemAberta] = useState(false);
  const [deletando, setDeletando] = useState(false);
  const [velocidadeAudio, setVelocidadeAudio] = useState(1);
  const [barReacaoFixa, setBarReacaoFixa] = useState(false);
  const [contatoModalAberto, setContatoModalAberto] = useState(false);
  const [contatoExtraido, setContatoExtraido] = useState(null);
  // Recibos persistidos também confirmam o status se o evento parcial omitir status.
  const statusConfirmado = mensagem.status === 'lida' || mensagem.lida_em ? 'lida'
    : mensagem.status === 'entregue' || mensagem.entregue_em ? 'entregue' : mensagem.status;
  const [statusAtual, setStatusAtual] = useState(statusConfirmado);
  const audioRef = React.useRef(null);
  const baixandoRef = useRef(false);

  // Tipo real do arquivo (áudio/imagem/vídeo/pdf), resolvido por MIME/extensão.
  // Um tipo_conteudo incorreto salvo pelo webhook não pode levar um áudio para o
  // visualizador de PDF: o navegador não exibe o arquivo no iframe e o baixa
  // automaticamente para a pasta Downloads a cada abertura da conversa.
  const tipoConteudo = resolverTipoConteudo(mensagem);

  // Sincronizar statusAtual com a prop mensagem.status para re-render imediato
  useEffect(() => {
    const prioridade = { 'lida': 3, 'entregue': 2, 'enviada': 1, 'pendente': 0, 'erro': -1 };
    setStatusAtual(atual => (prioridade[statusConfirmado] ?? -99) >= (prioridade[atual] ?? -99)
      ? statusConfirmado : atual);
  }, [statusConfirmado]);

  // Tentar parsear JSON mesmo se vier com caracteres problemáticos
  const tryParseContactJson = (texto) => {
    if (!texto) return null;
    // Tentativa 1: parse direto
    try { return JSON.parse(texto); } catch {}
    // Tentativa 2: o texto pode ter \n literal dentro de strings JSON que quebra o parse
    // Escapar \n e \r dentro de valores de string JSON
    try {
      const sanitized = texto.replace(/[\r\n]+/g, '\\n');
      return JSON.parse(sanitized);
    } catch {}
    // Tentativa 3: extrair displayName e vcard via regex direto no texto cru
    return null;
  };

  // Extrair informações do vCard
  const extrairContatosVCard = (texto) => {
    const obj = tryParseContactJson(texto);
    
    // Se parse funcionou e tem contactMessage
    if (obj?.contactMessage) {
      const displayName = obj.contactMessage.displayName || 'Contato';
      const vcardRaw = obj.contactMessage.vcard || '';
      const vcard = vcardRaw.replace(/\\n/g, '\n');
      
      let telefone = '';
      const waidMatch = vcard.match(/waid=([0-9]+)/);
      if (waidMatch) {
        telefone = waidMatch[1];
      } else {
        const telMatch = vcard.match(/TEL[^:\n]*:([^\n]+)/);
        if (telMatch) {
          const numMatch = telMatch[1].trim().match(/\+?([0-9]{8,})/);
          if (numMatch) telefone = numMatch[1];
        }
      }
      
      return [{ displayName, telefone, fotoUrl: null }];
    }
    
    // Fallback: extrair via regex direto no texto cru (quando JSON é inválido)
    if (texto.includes('contactMessage') && texto.includes('displayName')) {
      try {
        const displayNameMatch = texto.match(/"displayName"\s*:\s*"([^"]+)"/);
        const waidMatch = texto.match(/waid=([0-9]+)/);
        const telLineMatch = texto.match(/TEL[^:]*:([0-9+\s\-().]+?)(?:\\n|\\|")/);
        
        const displayName = displayNameMatch ? displayNameMatch[1] : 'Contato';
        let telefone = '';
        if (waidMatch) {
          telefone = waidMatch[1];
        } else if (telLineMatch) {
          const numMatch = telLineMatch[1].replace(/\D/g, '');
          if (numMatch.length >= 8) telefone = numMatch;
        }
        
        return [{ displayName, telefone, fotoUrl: null }];
      } catch { return []; }
    }
    
    return [];
  };
  
  const queryClient = useQueryClient();
  const isVendedor = mensagem.remetente === 'vendedor';

  // Metadados opcionais da mídia citada (ex.: foto/vídeo de um Status).
  // Citações antigas continuam sendo texto simples.
  const respostaCitadaMidia = (() => {
    try {
      const parsed = JSON.parse(mensagem.resposta_para_texto || '');
      if (
        (parsed?.kind === 'whatsapp_status' || parsed?.kind === 'quoted_media') &&
        typeof parsed?.media_url === 'string' &&
        parsed.media_url.startsWith('http')
      ) return parsed;
    } catch {}
    return null;
  })();
  const respostaCitadaTexto = respostaCitadaMidia?.label || mensagem.resposta_para_texto;

  // Ao clicar na citação, localizar a mensagem original por qualquer ID disponível.
  // Mensagens vindas de canais diferentes podem salvar a referência como ID do WhatsApp,
  // ID interno ou message_id; por isso não devemos depender de um único atributo.
  const idsMensagemCitada = [
    mensagem.resposta_para_whatsapp_id,
    mensagem.resposta_para_message_id,
    mensagem.resposta_para_id
  ].filter(Boolean).map(String);

  const irParaMensagemCitada = async () => {
    if (!idsMensagemCitada.length) return;

    const normalizarId = (valor) => String(valor || '')
      .trim()
      .replace(/^wamid\./i, '')
      .replace(/@(?:c\.us|s\.whatsapp\.net|g\.us)$/i, '');

    const idsNormalizados = new Set(idsMensagemCitada.map(normalizarId));
    const encontrarNoDom = () => {
      const candidatos = document.querySelectorAll('[data-msg-whatsapp-id], [data-msg-id], [data-msg-message-id]');
      return Array.from(candidatos).find((item) => {
        const idsItem = [
          item.dataset.msgWhatsappId,
          item.dataset.msgId,
          item.dataset.msgMessageId
        ].filter(Boolean).map(normalizarId);
        return idsItem.some((id) => idsNormalizados.has(id));
      });
    };
    const destacar = (el) => {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('ring-2', 'ring-blue-400', 'msg-destacada');
      setTimeout(() => el.classList.remove('ring-2', 'ring-blue-400', 'msg-destacada'), 3500);
    };

    const existente = encontrarNoDom();
    if (existente) {
      destacar(existente);
      return;
    }

    // A mensagem citada pode estar fora da página atualmente carregada.
    // Busca pelo ID externo do WhatsApp, mescla o trecho no cache e tenta novamente.
    try {
      const resp = await base44.functions.invoke('buscarMensagensBatePapo', {
        conversa_id: conversaId || mensagem.conversa_id,
        modo: 'localizar',
        whatsapp_message_id: mensagem.resposta_para_whatsapp_id || idsMensagemCitada[0],
        contexto_antes: 40,
        contexto_depois: 40,
      });
      const data = resp?.data;
      if (!data?.success || !Array.isArray(data.resultados) || data.resultados.length === 0) {
        toast.info('O áudio original não está disponível no histórico desta conversa.');
        return;
      }

      const idConversa = conversaId || mensagem.conversa_id;
      queryClient.setQueryData(['mensagens-whatsapp', idConversa], (old = []) => {
        const map = new Map();
        [...data.resultados, ...old].forEach((item) => map.set(item.id, item));
        return Array.from(map.values()).sort((a, b) =>
          new Date(a.data_envio || a.created_date).getTime() -
          new Date(b.data_envio || b.created_date).getTime()
        );
      });

      for (const espera of [80, 160, 300, 500, 800, 1200]) {
        await new Promise((resolve) => setTimeout(resolve, espera));
        const carregada = encontrarNoDom();
        if (carregada) {
          destacar(carregada);
          return;
        }
      }
      toast.info('A mensagem foi carregada, mas não pôde ser exibida nesta tela.');
    } catch (erro) {
      if (erro?.response?.status !== 404) console.warn('Erro ao localizar mensagem citada:', erro);
      toast.info('O áudio original não está disponível no histórico desta conversa.');
    }
  };



  // Confirmar leitura ao montar a mensagem (se for mensagem de cliente)
  useEffect(() => {
    if (document.visibilityState === 'visible' && document.hasFocus() && mensagem.remetente === 'cliente' && (mensagem.status === 'entregue' || mensagem.status === 'enviada')) {
      base44.functions.invoke('confirmarLeituraMensagem', {
        mensagem_id: mensagem.id,
        conversa_id: conversaId
      }).catch(e => console.warn('Erro ao confirmar leitura:', e.message));
    }
  }, [mensagem.id]);

  // Auto-carregar mídia ao montar
  useEffect(() => {
    const tiposMidia = ['audio', 'imagem', 'video'];
    if (!tiposMidia.includes(tipoConteudo)) return;
    if (mensagem.id?.startsWith('temp_')) return;
    if (isPacoteFigurinha(mensagem.arquivo_url)) return; // pacote de figurinhas (.was) nunca é exibível

    // Áudio recebido deve ser copiado imediatamente para o storage do CRM.
    // Uma URL pública/temporária da D-API pode tocar, mas demora para informar
    // a duração e pode expirar. Só considerar pronto quando for permanente.
    const urlRecebida = mensagem.arquivo_url || '';
    const urlPermanente = urlRecebida.includes('base44') || urlRecebida.includes('supabase') || urlRecebida.includes('amazonaws');
    // Áudio antigo gravado como base64: o backend converte em URL do storage, que
    // é o que mantém o player carregado ao sair e voltar para a conversa.
    const audioBase64 = tipoConteudo === 'audio' && urlRecebida.startsWith('data:');
    if (isUrlValida(urlRecebida, mensagem.download_status) && mensagem.arquivo_url !== urlFalhouRef.current && (tipoConteudo !== 'audio' || urlPermanente)) {
      if (tipoConteudo === 'audio') guardarAudioUrl(audioKey, sanitizeUrl(urlRecebida));
      setMediaUrl(sanitizeUrl(urlRecebida));
      // A URL já está pronta: encerrar qualquer carregamento anterior que tenha
      // sido interrompido por uma atualização da mensagem (o player precisa
      // aparecer, não o spinner).
      setLoadingMedia(false);
      return;
    }
    if (audioBase64 && !audioUrlsResolvidas.get(audioKey)) setMediaUrl(sanitizeUrl(urlRecebida));

    // Não aguardar clique nem temporizador: iniciar o download assim que a
    // mensagem entrar no bate-papo, inclusive quando o webhook marcar pendente.
    // Assim o player já recebe uma URL permanente e consegue ler a duração.

    // Sem URL permanente: tentar baixar imediatamente
    const urlAtual = mensagem.arquivo_url || '';
    if (!urlAtual && !mensagem.media_id) return;

    const jaResolvida = tipoConteudo === 'audio' ? audioUrlsResolvidas.get(audioKey) : null;
    if (jaResolvida && jaResolvida !== urlFalhouRef.current) {
      setMediaUrl(jaResolvida);
      setLoadingMedia(false);
      return;
    }
    let ativa = true;
    setLoadingMedia(true);
    const keyPendente = tipoConteudo === 'audio' ? audioKey : null;
    const requisicao = solicitarMidia(audioKey, {
      mensagem_id: mensagem.id,
      arquivo_url: mensagem.arquivo_url || null,
      conversa_id: conversaId || mensagem.conversa_id
    });
    requisicao.then(res => {
      const url = res?.data?.arquivo_url;
      if (url && isUrlValida(url, 'baixado')) {
        const pronta = sanitizeUrl(url);
        if (keyPendente) guardarAudioUrl(keyPendente, pronta);
        if (ativa) setMediaUrl(pronta);
      }
    }).catch(err => {
      console.warn('baixarMidia falhou:', err?.message);
    }).finally(() => setLoadingMedia(false));
    return () => { ativa = false; };
  }, [mensagem.id, mensagem.arquivo_url, mensagem.media_id, mensagem.download_status, tipoConteudo]);

  // Quando o banco atualizar arquivo_url (ex: download feito em background), refletir no estado
  // Mas não re-setar URL que já falhou (causaria loop)
  useEffect(() => {
    if (tipoConteudo !== 'audio' && isUrlValida(mensagem.arquivo_url, mensagem.download_status) && !mediaUrl && mensagem.arquivo_url !== urlFalhouRef.current) {
      setMediaUrl(sanitizeUrl(mensagem.arquivo_url));
      if (tipoConteudo === 'audio') guardarAudioUrl(audioKey, sanitizeUrl(mensagem.arquivo_url));
    }
  }, [mensagem.arquivo_url, mensagem.download_status]);

  const [ocultaParaMim, setOcultaParaMim] = useState(false);
  const apagarParaMim = () => {
    if (!window.confirm('Ocultar esta mensagem apenas para você nesta sessão do CRM? O histórico será preservado.')) return;
    setOcultaParaMim(true);
    toast.success('Mensagem ocultada nesta sessão do CRM. O histórico foi preservado.');
  };
  const apagarParaTodos = () => {
    toast.info('Apagar para todos ainda não está disponível: a operação remota precisa ser validada na D-API. Nenhuma mensagem foi excluída.');
  };
  const menuExclusao = (
    <>
      <DropdownMenuItem onClick={apagarParaMim} className="text-red-600 focus:text-red-600">
        <Trash2 className="w-4 h-4 mr-2" />Apagar para mim
      </DropdownMenuItem>
      <DropdownMenuItem onClick={apagarParaTodos} className="text-red-600 focus:text-red-600">
        <Trash2 className="w-4 h-4 mr-2" />Apagar para todos (indisponível)
      </DropdownMenuItem>
    </>
  );


  const handleCarregarMidia = () => {
    if (loadingMedia) return;
    if (mediaUrl && mediaUrl !== urlFalhouRef.current && isUrlValida(mediaUrl)) return;

    // Se já tem URL do storage, tentar usar diretamente (ignorar download_status ao clicar manualmente)
    const url = mensagem.arquivo_url || '';
    if (tipoConteudo !== 'audio' && url.includes('base44.app/api/apps') && url.startsWith('https://') && !url.includes('.enc')) {
      const nomeArquivo = url.split('?')[0].split('/').pop();
      if (/\.[a-zA-Z0-9]{2,5}$/.test(nomeArquivo)) {
        setMediaUrl(sanitizeUrl(url));
        return;
      }
    }

    // Sem URL do storage: tentar baixar via backend
    if (!url && !mensagem.media_id) return;

    setLoadingMedia(true);
    solicitarMidia(audioKey, {
      mensagem_id: mensagem.id,
      arquivo_url: mensagem.arquivo_url || null,
      conversa_id: conversaId || mensagem.conversa_id
    })
      .then(res => {
        const data = res?.data;
        const url = data?.arquivo_url;
        if (url && url !== 'indisponivel' && isUrlValida(url, 'baixado')) {
          setMediaUrl(sanitizeUrl(url));
        } else {
          toast.error('Não foi possível carregar a mídia. Tente novamente.');
        }
      })
      .catch(() => toast.error('Erro ao carregar mídia.'))
      .finally(() => setLoadingMedia(false));
  };

  // Download: garante URL permanente via backend antes de baixar
  const handleDownload = async (url, nomeArquivo) => {
    if (!url || baixandoRef.current) return;
    baixandoRef.current = true;
    setTimeout(() => { baixandoRef.current = false; }, 2000);
    
    let urlFinal = sanitizeUrl(url);
    
    // Se a URL não é permanente (não é do nosso storage), buscar via backend
    const isPermanente = url.includes('base44') || url.includes('supabase') || url.includes('amazonaws') || url.includes('.backblazeb2.com/');
    if (!isPermanente) {
      toast.message('Preparando arquivo...');
      try {
        const res = await base44.functions.invoke('baixarMidiaWhatsApp', {
          mensagem_id: mensagem.id,
          arquivo_url: url,
          conversa_id: conversaId || mensagem.conversa_id
        });
        if (res?.data?.arquivo_url) {
          urlFinal = sanitizeUrl(res.data.arquivo_url);
          setMediaUrl(urlFinal);
        }
      } catch (e) {
        console.warn('Erro ao obter URL permanente:', e);
      }
    }
    
    // Salva o arquivo uma única vez, com o nome correto (sem abrir abas).
    toast.message('Baixando...');
    const baixou = await baixarArquivo(urlFinal, nomeArquivoEfetivo(mensagem) || nomeArquivo, mensagem.id);
    if (baixou) toast.success('Arquivo baixado');
    else toast.error('Não foi possível baixar o arquivo. Tente novamente.');
    return baixou;
  };

  // Download do PDF dentro do visualizador: feedback "Baixando..." inline + erro com
  // tentar novamente, sem toasts (o feedback fica no próprio diálogo).
  const baixarPdfDialog = async (url, nome) => {
    if (baixandoPdf || !url) return;
    setBaixandoPdf(true);
    setErroPdf('');
    try {
      let urlFinal = sanitizeUrl(url);
      const isPermanente = url.includes('base44') || url.includes('supabase') || url.includes('amazonaws') || url.includes('.backblazeb2.com/');
      if (!isPermanente) {
        try {
          const res = await base44.functions.invoke('baixarMidiaWhatsApp', {
            mensagem_id: mensagem.id,
            arquivo_url: url,
            conversa_id: conversaId || mensagem.conversa_id,
          });
          if (res?.data?.arquivo_url) urlFinal = sanitizeUrl(res.data.arquivo_url);
        } catch (e) {
          console.warn('Erro ao obter URL permanente do PDF:', e);
        }
      }
      // REGRA: usa o nome original do arquivo (nunca renomeia). Se não houver nome
      // original, baixarArquivo cai para o nome real da URL (storage), nunca um
      // nome genérico como "Documento PDF".
      const ok = await baixarArquivo(urlFinal, nomeArquivoEfetivo(mensagem));
      if (!ok) setErroPdf('Não foi possível baixar o arquivo. Tente novamente.');
    } catch {
      setErroPdf('Não foi possível baixar o arquivo. Tente novamente.');
    } finally {
      setBaixandoPdf(false);
    }
  };

  const handleTranscrever = async () => {
    if (!mediaUrl) return;
    setTranscrevendo(true);
    try {
      const res = await base44.functions.invoke('transcreverAudio', {
        arquivo_url: mediaUrl,
        mensagem_id: mensagem.id
      });
      if (res.data?.transcricao) setTranscricao(res.data.transcricao);
    } catch (err) {
      console.error('Erro ao transcrever:', err);
    } finally {
      setTranscrevendo(false);
    }
  };

  const formatarTexto = (texto) => {
    if (!texto) return null;
    // Processar formatação WhatsApp (*bold*, _italic_, ~strike~) + URLs clicáveis
    const boldItalicRegex = /(\*[^*]+\*|_[^_]+_|~[^~]+~)/g;
    const parts = texto.split(boldItalicRegex);
    const result = [];
    parts.forEach((part, i) => {
      if (!part) return;
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        result.push(<strong key={i}>{part.slice(1, -1)}</strong>);
      } else if (part.startsWith('_') && part.endsWith('_') && part.length > 2) {
        result.push(<em key={i}>{part.slice(1, -1)}</em>);
      } else if (part.startsWith('~') && part.endsWith('~') && part.length > 2) {
        result.push(<s key={i}>{part.slice(1, -1)}</s>);
      } else {
        // Detectar links dentro do texto comum
        const linkClass = isVendedor ? 'text-blue-700 hover:text-blue-800' : 'text-blue-600 hover:text-blue-500';
        result.push(...renderTextWithLinks(part, linkClass));
      }
    });
    return result.length > 0 ? result : null;
  };

  // Detectar se é uma mensagem JSON codificada do WhatsApp (mensagens internas)
  const isJsonEncodedMessage = () => {
    if (!mensagem.texto) return false;
    // Nunca bloquear mensagens de contato
    if (mensagem.texto.includes('contactMessage') || mensagem.texto.includes('BEGIN:VCARD')) return false;
    try {
      const obj = JSON.parse(mensagem.texto);
      // CPF, códigos, valores e outros textos compostos apenas por números são
      // JSON válido como valor primitivo, mas continuam sendo mensagens normais.
      // Somente objetos estruturados podem representar mensagens internas.
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
      if (obj.contactMessage) return false;
      if (obj.__template) return false; // mensagem de template rico — não bloquear
      if (obj.__lista) return false; // menu de lista interativa — não bloquear
      if (obj.senderKeyDistributionMessage) return true;
      if (obj.protocolMessage) return true;
      if (obj.ephemeralMessage) return true;
      return true;
    } catch (e) {
      return false;
    }
  };

  // Tentar parsear mensagem de template rico (imagem + botões)
  const parseTemplateMsg = () => {
    if (!mensagem.texto) return null;
    try {
      const obj = JSON.parse(mensagem.texto);
      if (obj?.__template) return obj;
    } catch {}
    return null;
  };

  // Tentar parsear menu de lista interativa (D-API) — opções clicáveis, igual ao WhatsApp
  const parseListaMsg = () => {
    if (!mensagem.texto) return null;
    try {
      const obj = JSON.parse(mensagem.texto);
      if (obj?.__lista) return obj;
    } catch {}
    return null;
  };

  const renderConteudo = () => {
    // Ignorar mensagens internas do WhatsApp codificadas
    if (isJsonEncodedMessage()) {
      return null;
    }

    // Menu de lista interativa recebido via D-API — renderizar como opções clicáveis
    const lista = parseListaMsg();
    if (lista) {
      return (
        <div className={`flex flex-col rounded-xl overflow-hidden w-72 ${isVendedor ? 'bg-black/5' : 'bg-white border border-slate-200'}`}>
          {(lista.titulo || lista.descricao) && (
            <div className="px-3 py-2 border-b border-black/10">
              {lista.titulo && <p className="text-xs font-bold">{lista.titulo}</p>}
              {lista.descricao && <p className="text-xs opacity-80 mt-0.5 whitespace-pre-wrap">{lista.descricao}</p>}
            </div>
          )}
          <div className="flex flex-col divide-y divide-black/5">
            {(lista.opcoes || []).map((op, i) => (
              <button
                key={i}
                type="button"
                onClick={() => onSelecionarOpcaoLista?.(op.titulo)}
                disabled={!onSelecionarOpcaoLista}
                className={`flex items-center justify-between gap-2 px-3 py-2.5 text-left text-xs transition-colors hover:bg-black/5 ${!onSelecionarOpcaoLista ? 'cursor-default opacity-80' : 'cursor-pointer'}`}
              >
                <span className="flex-1">
                  {op.titulo}
                  {op.descricao && <span className="block text-[11px] opacity-60">{op.descricao}</span>}
                </span>
                <span className="w-3.5 h-3.5 rounded-full border border-slate-400 flex-shrink-0" />
              </button>
            ))}
          </div>
          {lista.rodape && <p className="text-[10px] px-3 py-1.5 opacity-60">{lista.rodape}</p>}
        </div>
      );
    }

    // Mensagem de template rico (enviada via API Oficial com imagem/botões)
    const tmpl = parseTemplateMsg();
    if (tmpl) {
      const hasImage = tmpl.header_type === 'IMAGE' && tmpl.header_url && !/^\d+$/.test(String(tmpl.header_url).trim());
      const hasVideo = tmpl.header_type === 'VIDEO' && tmpl.header_url && !/^\d+$/.test(String(tmpl.header_url).trim());
      const botoes = Array.isArray(tmpl.botoes) ? tmpl.botoes : [];
      return (
        <div className={`flex flex-col rounded-xl overflow-hidden w-64 ${isVendedor ? 'bg-black/5' : 'bg-white border border-slate-200'}`}>
          {/* Imagem do cabeçalho */}
          {hasImage && (
            <img
              src={tmpl.header_url}
              alt="Template"
              className="w-full object-cover max-h-40 rounded-t-xl"
              onError={e => { e.target.style.display = 'none'; }}
            />
          )}
          {hasVideo && (
            <video src={tmpl.header_url} className="w-full max-h-40 rounded-t-xl bg-black" controls />
          )}
          {/* Fallback para handle numérico: mostrar ícone de imagem */}
          {['IMAGE', 'VIDEO'].includes(tmpl.header_type) && tmpl.header_url && /^\d+$/.test(String(tmpl.header_url).trim()) && (
            <div className={`w-full h-28 flex items-center justify-center text-xs ${isVendedor ? 'bg-white/10 text-white/50' : 'bg-slate-100 text-slate-400'}`}>
              🖼️ Mídia do template
            </div>
          )}
          {/* Corpo */}
          <div className="px-3 py-2">
            <p className="text-xs break-words whitespace-pre-wrap">{formatarTexto(tmpl.corpo)}</p>
          </div>
          {/* Botões — pílula branca estilo WhatsApp/COVID oficial */}
          {botoes.length > 0 && (
            <div className="mt-1 mb-2 mx-2 flex flex-col gap-1.5">
              {botoes.map((btn, i) => {
                const textoBotao = btn.texto || btn.text;
                return (
                  <div
                    key={i}
                    className="flex items-center justify-center gap-2 bg-white rounded-lg border border-slate-300 py-2 px-3 text-[13px] font-medium text-[#075E54]"
                  >
                    <ArrowUpRight className="w-3.5 h-3.5 flex-shrink-0" />
                    <span className="truncate">{textoBotao}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    // PRIMEIRO: Verificar se é contactMessage (pode vir com qualquer tipo_conteudo)
    const textoParaCheck = mensagem.texto || '';
    if (textoParaCheck.includes('contactMessage') || textoParaCheck.includes('BEGIN:VCARD')) {
      const contatos = extrairContatosVCard(textoParaCheck);
      if (contatos.length > 0) {
        return (
          <div className="flex flex-col gap-3">
            {contatos.map((contato, idx) => {
              const numLimpo = (contato.telefone || '').replace(/\D/g, '');
              let telFormatado = contato.telefone || '';
              if (numLimpo.length === 13) {
                telFormatado = `+${numLimpo.slice(0,2)} ${numLimpo.slice(2,4)} ${numLimpo.slice(4,9)}-${numLimpo.slice(9)}`;
              } else if (numLimpo.length === 12) {
                telFormatado = `+${numLimpo.slice(0,2)} ${numLimpo.slice(2,4)} ${numLimpo.slice(4,8)}-${numLimpo.slice(8)}`;
              } else if (numLimpo.length === 11) {
                telFormatado = `(${numLimpo.slice(0,2)}) ${numLimpo.slice(2,7)}-${numLimpo.slice(7)}`;
              } else if (numLimpo.length === 10) {
                telFormatado = `(${numLimpo.slice(0,2)}) ${numLimpo.slice(2,6)}-${numLimpo.slice(6)}`;
              }
              return (
                <div key={idx} className={`flex flex-col w-64 rounded-xl overflow-hidden shadow-sm ${isVendedor ? 'bg-black/5 border border-black/10' : 'bg-white border border-slate-200'}`}>
                  <div className={`flex items-center gap-3 p-3 ${isVendedor ? 'bg-black/5' : 'bg-slate-50 border-b border-slate-100'}`}>
                    <div className="w-11 h-11 rounded-full bg-slate-300 flex items-center justify-center flex-shrink-0">
                      <svg viewBox="0 0 24 24" className="w-7 h-7 text-slate-500 fill-current"><path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z"/></svg>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`font-semibold text-sm truncate ${isVendedor ? 'text-white' : 'text-slate-900'}`}>{contato.displayName}</p>
                      {telFormatado && (
                        <p className={`text-xs truncate ${isVendedor ? 'text-white/70' : 'text-slate-500'}`}>{telFormatado}</p>
                      )}
                    </div>
                  </div>
                  {numLimpo && (
                    <button
                      onClick={async () => {
                        try {
                          const convs = await base44.entities.ConversaWhatsapp.filter({ cliente_telefone: numLimpo, empresa_id: user?.empresa_id });
                          if (convs.length > 0) {
                            window.location.href = `/BatePapo?conversa_id=${convs[0].id}`;
                          } else {
                            const novaConv = await base44.entities.ConversaWhatsapp.create({ empresa_id: user?.empresa_id, cliente_telefone: numLimpo, cliente_nome: contato.displayName, status: 'ativa' });
                            window.location.href = `/BatePapo?conversa_id=${novaConv.id}`;
                          }
                        } catch { toast.error('Erro ao abrir conversa'); }
                      }}
                      className={`w-full py-2.5 text-sm font-semibold border-t transition-colors ${isVendedor ? 'border-black/10 text-green-700 hover:bg-black/5' : 'border-slate-100 text-green-600 hover:bg-green-50'}`}
                    >
                      Conversar
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        );
      }
    }

    switch (tipoConteudo) {
      case 'texto': {
        return (
          <div className="flex flex-col gap-1">
            {/* Versão anterior — meia opacidade quando a mensagem foi editada */}
            {mensagem.editada && mensagem.texto_anterior && (
              <div className="text-xs leading-snug line-through opacity-40 whitespace-pre-wrap" title={mensagem.data_edicao ? `Editada em ${new Date(mensagem.data_edicao).toLocaleString('pt-BR')}` : 'Editada'}>
                {mensagem.texto_anterior}
              </div>
            )}
            <p className="break-words whitespace-pre-wrap">{formatarTexto(mensagem.texto)}</p>
            {/* Marcador "Editada" estilo WhatsApp */}
            {mensagem.editada && (
              <span className="text-[10px] italic opacity-50 -mb-1">
                ✏️ Editada{mensagem.data_edicao ? ` • ${format(new Date(mensagem.data_edicao), 'HH:mm', { locale: ptBR })}` : ''}
              </span>
            )}
          </div>
        );
      }

      case 'figurinha':
      case 'imagem':
        return (
          <div className="w-full">
            <div className="w-full">
              {loadingMedia ? (
                <div className="flex items-center gap-2 bg-white/10 rounded-lg p-4 w-full h-32 justify-center">
                  <Loader2 className="w-5 h-5 animate-spin" />
                </div>
              ) : mediaUrl ? (
                <div className="relative group/img w-full">
                  <img
                    src={mediaUrl}
                    alt="Imagem"
                    className="rounded-lg w-full h-auto cursor-pointer hover:opacity-90 transition-opacity object-cover"
                    onError={(e) => { e.target.onerror = null; urlFalhouRef.current = mediaUrl; setMediaUrl(null); }}
                    onClick={() => setImagemAberta(true)}
                  />
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDownload(mediaUrl, nomeArquivoEfetivo(mensagem)); }}
                    className="absolute bottom-2 right-2 bg-black/50 hover:bg-black/70 text-white rounded-full p-1.5 opacity-0 group-hover/img:opacity-100 transition-opacity"
                    title="Baixar imagem"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : isPacoteFigurinha(mensagem.arquivo_url) ? (
                <div className="flex flex-col items-center justify-center gap-1 bg-white/10 rounded-lg p-4 w-32 h-32 text-center">
                  <span className="text-base">🎨</span>
                  <span className="text-[10px] opacity-70">Figurinha indisponível</span>
                </div>
              ) : (
                <button onClick={handleCarregarMidia} className="flex items-center gap-2 bg-white/10 hover:bg-white/20 rounded-lg p-4 text-sm opacity-75 transition-colors cursor-pointer">
                  <Download className="w-4 h-4" /> Carregar imagem
                </button>
              )}
              {mensagem.texto && !textoIsPadraoMidia(mensagem.texto) && (
                <p className="mt-1 break-words whitespace-pre-wrap opacity-90">{formatarTexto(mensagem.texto)}</p>
              )}
            </div>
            {imagemAberta && mediaUrl && (
              <ImagemZoom url={mediaUrl} onClose={() => setImagemAberta(false)} onDownload={() => handleDownload(mediaUrl, nomeArquivoEfetivo(mensagem))} />
            )}
          </div>
        );

      case 'audio':
        const velocidades = [1, 1.5, 2];
        const proximaVelocidade = velocidades[(velocidades.indexOf(velocidadeAudio) + 1) % velocidades.length];
        return (
          <div className="flex flex-col gap-2 min-w-[200px]">
            {loadingMedia && !mediaUrl ? (
              <div className="flex items-center gap-2 bg-white/10 rounded-lg p-3">
                <Loader2 className="w-5 h-5 animate-spin flex-shrink-0" />
                <span className="text-sm opacity-75">Carregando áudio...</span>
              </div>
            ) : !mediaUrl ? (
              <button onClick={handleCarregarMidia} className="flex items-center gap-2 bg-white/10 hover:bg-white/20 rounded-lg p-3 text-sm opacity-75 transition-colors cursor-pointer">
                <Download className="w-4 h-4 flex-shrink-0" /> Carregar áudio
              </button>
            ) : mediaUrl ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  {(() => {
                    const nomeRemetente = isVendedor
                      ? (mensagem.atendente_nome || mensagem.usuario_nome || user?.nome_perfil || user?.full_name || 'Atendente')
                      : (mensagem.remetente_nome || conversa?.cliente_nome || 'Cliente');
                    const inicial = (nomeRemetente.trim().charAt(0) || '?').toUpperCase();
                    const foto = isVendedor ? user?.foto_perfil : conversa?.foto_url;
                    return (
                      <div className="w-8 h-8 rounded-full flex-shrink-0 overflow-hidden flex items-center justify-center bg-gradient-to-br from-blue-400 to-blue-600 text-white text-xs font-bold border border-black/10">
                        {foto
                          ? <img src={foto} alt="" className="w-full h-full object-cover" onError={(e) => { e.target.style.display = 'none'; }} />
                          : <span>{inicial}</span>}
                      </div>
                    );
                  })()}
                  <audio 
                    key={mediaUrl}
                    ref={audioRef}
                    controls 
                    className="flex-1 h-8" 
                    src={mediaUrl} 
                    preload="metadata"
                    data-chat-audio="true"
                    data-conversa-id={String(conversaId || '')}
                    data-mensagem-id={String(mensagem.id || '')}
                    style={{ minWidth: '180px' }}
                    onEnded={(event) => {
                      const atual = event.currentTarget;
                      const audiosDaConversa = Array.from(
                        document.querySelectorAll('audio[data-chat-audio="true"]')
                      ).filter(audio => audio.dataset.conversaId === String(conversaId || ''));
                      const indiceAtual = audiosDaConversa.indexOf(atual);
                      const proximoAudio = indiceAtual >= 0 ? audiosDaConversa[indiceAtual + 1] : null;
                      if (!proximoAudio) return;

                      // Preservar a velocidade escolhida e iniciar o áudio seguinte.
                      proximoAudio.playbackRate = atual.playbackRate || 1;
                      proximoAudio.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      proximoAudio.play().catch(error => {
                        console.warn('Navegador bloqueou o início automático do próximo áudio:', error?.message);
                      });
                    }}
                    onError={(e) => {
                      console.warn('Erro ao reproduzir áudio:', e.currentTarget.error?.code);
                      urlFalhouRef.current = mediaUrl;
                      audioUrlsResolvidas.delete(audioKey);
                      setMediaUrl(null);
                      // Uma única recuperação automática; depois permitir nova tentativa manual.
                      if (!recuperacaoAudioRef.current) {
                        recuperacaoAudioRef.current = true;
                        handleCarregarMidia();
                      }
                    }}
                  >

                  </audio>
                  <button
                    onClick={() => {
                      setVelocidadeAudio(proximaVelocidade);
                      if (audioRef.current) audioRef.current.playbackRate = proximaVelocidade;
                    }}
                    title="Velocidade de reprodução"
                    className="flex-shrink-0 h-8 px-2 rounded-md bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
                  >
                    {velocidadeAudio}x
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  {transcricao ? (
                    <div className={`text-xs flex-1 px-2 py-1.5 rounded-lg italic ${isVendedor ? 'bg-white/15 text-white/90' : 'bg-slate-100 text-slate-600'}`}>
                      🗒️ {transcricao}
                    </div>
                  ) : (
                    <button
                      onClick={handleTranscrever}
                      disabled={transcrevendo}
                      className={`flex items-center gap-1 text-xs px-2 py-1 rounded-lg flex-1 transition-colors ${
                        isVendedor ? 'bg-white/15 hover:bg-white/25 text-white/80' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
                      }`}
                    >
                      {transcrevendo ? <><Loader2 className="w-3 h-3 animate-spin" /> Transcrevendo...</> : <><Mic className="w-3 h-3" /> Transcrever</>}
                    </button>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        );

      case 'video':
        return (
          <VideoMensagem
            mediaUrl={mediaUrl}
            loadingMedia={loadingMedia}
            onCarregar={handleCarregarMidia}
            onDownload={() => handleDownload(mediaUrl, mensagem.arquivo_nome)}
            onErro={() => { urlFalhouRef.current = mediaUrl; audioUrlsResolvidas.delete(audioKey); setMediaUrl(null); }}
            arquivoNome={mensagem.arquivo_nome}
            texto={mensagem.texto}
            textoIsPadrao={textoIsPadraoMidia}
          />
        );

      case 'pdf':
      case 'documento': {
        const urlDoc = mediaUrl;
        const nomeDoc = nomeArquivoEfetivo(mensagem) || 'Documento PDF';
        const isPdf = tipoConteudo === 'pdf'
          || nomeDoc.toLowerCase().endsWith('.pdf')
          || mensagem.mime_type === 'application/pdf'
          || (urlDoc || '').toLowerCase().includes('.pdf');
        return (
          <div>
            <div
              className={`flex flex-col rounded-xl overflow-hidden w-56 cursor-pointer border ${isVendedor ? 'border-white/20 bg-white/10' : 'border-slate-200 bg-slate-50'}`}
              onClick={() => urlDoc && setPdfAberto(true)}
            >
              {loadingMedia ? (
                <div className="w-full h-28 flex items-center justify-center bg-slate-100">
                  <Loader2 className="w-6 h-6 animate-spin text-slate-400" />
                </div>
              ) : !urlDoc ? (
                <button onClick={(e) => { e.stopPropagation(); handleCarregarMidia(); }} className="w-full h-28 flex flex-col items-center justify-center gap-2 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer">
                  <Download className="w-6 h-6 text-slate-400" />
                  <span className="text-xs text-slate-500">Carregar documento</span>
                </button>
              ) : urlDoc && isPdf ? (
                <div className="relative w-full h-36 bg-gradient-to-br from-red-50 to-red-100 flex items-center justify-center overflow-hidden">
                  <FileText className="w-12 h-12 text-red-400" />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/10 opacity-0 hover:opacity-100 transition-opacity">
                    <Maximize2 className="w-8 h-8 text-white drop-shadow" />
                  </div>
                </div>
              ) : (
                <div className="w-full h-28 bg-red-50 flex items-center justify-center">
                  <FileText className="w-12 h-12 text-red-400" />
                </div>
              )}
              <div className={`flex items-center gap-2 px-3 py-2 ${isVendedor ? 'bg-white/10' : 'bg-white border-t border-slate-100'}`}>
                <FileText className="w-4 h-4 flex-shrink-0 text-red-500" />
                <div className="flex-1 min-w-0">
                  <p className="truncate text-xs font-medium">{nomeDoc}</p>
                  {mensagem.arquivo_tamanho > 0 && (
                    <p className="text-[10px] opacity-60">{(mensagem.arquivo_tamanho / 1024 / 1024).toFixed(2)} MB</p>
                  )}
                </div>
                {urlDoc && (
                  <button onClick={(e) => { e.stopPropagation(); handleDownload(urlDoc, nomeArquivoEfetivo(mensagem)); }} className="flex-shrink-0 hover:opacity-70 transition-opacity" title="Baixar arquivo">
                    <Download className="w-4 h-4" />
                  </button>
                )}
              </div>
              {mensagem.texto && mensagem.texto.trim() && !textoIsPadraoMidia(mensagem.texto) && (
                <div className={`px-3 pb-2 break-words whitespace-pre-wrap text-slate-900`}>
                  {formatarTexto(mensagem.texto)}
                </div>
              )}
            </div>

            <PdfMensagemDialog open={pdfAberto} onOpenChange={setPdfAberto}
              url={urlDoc} nome={nomeDoc} isPdf={isPdf} mensagemId={mensagem.id}
              baixando={baixandoPdf} erro={erroPdf} onBaixar={() => baixarPdfDialog(urlDoc, nomeDoc)} />
          </div>
        );
      }

      default:
        return <p className="text-slate-500 italic text-sm">Tipo não suportado</p>;
    }
  };

  const isSticker = tipoConteudo === 'imagem' && (
    mensagem.arquivo_nome?.toLowerCase().includes('sticker') ||
    mensagem.texto === 'Sticker' ||
    (!mensagem.texto && mensagem.arquivo_url && !mensagem.arquivo_nome)
  );

  // Imagem sem texto = sem balão azul, renderizar direto como bloco limpo
  // Se tiver texto (legenda), cai no bloco padrão com balão para mostrar a legenda
  // Textos padrão gerados pelo webhook não são legendas reais
  const TEXTOS_PADRAO_MIDIA = ['Imagem', 'Áudio', 'Vídeo', 'Video', 'Audio', 'imagem', 'audio', 'video'];
  const textoIsPadraoMidia = (texto) => {
    if (!texto) return true;
    const t = texto.trim();
    if (!t) return true;
    if (TEXTOS_PADRAO_MIDIA.includes(t)) return true;
    // Textos como "📎 nome_arquivo.ogg" gerados pelo webhook não são legendas reais
    if (/^📎\s+\S+$/.test(t)) return true;
    return false;
  };
  const textoVazio = textoIsPadraoMidia(mensagem.texto);
  const isContatoMsg = !!(mensagem.texto && (mensagem.texto.includes('contactMessage') || mensagem.texto.includes('BEGIN:VCARD')));
  const isImagemLimpa = tipoConteudo === 'imagem' && textoVazio && !isContatoMsg;

  // Atalho "Encaminhar" exibido ao lado do balão — somente para Imagem e PDF/Documento (não texto/áudio/vídeo)
  const mostrarAtalhoEncaminhar = !modoSelecao && ['imagem', 'pdf', 'documento'].includes(tipoConteudo);
  const atalhoEncaminhar = mostrarAtalhoEncaminhar ? (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onEncaminhar?.(mensagem); }}
      className="self-center flex-shrink-0 w-9 h-9 bg-white rounded-full shadow-md border border-slate-200 flex items-center justify-center hover:scale-105 hover:shadow-lg active:scale-95 transition-all z-10"
      title="Encaminhar"
      aria-label="Encaminhar"
    >
      <Forward className="w-4 h-4 text-slate-600" />
    </button>
  ) : null;

  if (ocultaParaMim) return <div className="text-xs italic text-slate-400 px-3 py-2">Mensagem ocultada nesta sessão. O histórico permanece salvo.</div>;

  if (isImagemLimpa) {
    const stickerSize = 33;
    return (
      <div
        data-msg-whatsapp-id={mensagem.whatsapp_message_id || undefined}
        data-msg-id={mensagem.id || undefined}
        data-msg-message-id={mensagem.message_id || mensagem.media_id || undefined}
        className={`flex ${isVendedor ? 'justify-end' : 'justify-start'} gap-2 group animate-in fade-in slide-in-from-bottom-2 duration-300 rounded-lg transition-shadow`}
      >
        {modoSelecao && (
          <button type="button" onClick={() => onToggleSelecao?.(mensagem.id)} className="self-center flex-shrink-0 p-1" aria-label="Selecionar mensagem">
            {selecionada
              ? <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-emerald-600 text-white"><Check className="w-3.5 h-3.5" /></span>
              : <span className="inline-flex items-center justify-center w-5 h-5 rounded-md border-2 border-slate-300 bg-white/80" />}
          </button>
        )}
        {!isVendedor && atalhoEncaminhar}
        <div
          onClick={modoSelecao ? () => onToggleSelecao?.(mensagem.id) : undefined}
          style={isSticker
            ? { position: 'relative', maxWidth: stickerSize, minWidth: stickerSize }
            : { position: 'relative', borderRadius: 12, overflow: 'hidden', boxShadow: '0 1px 4px rgba(0,0,0,0.18)', maxWidth: 280, minWidth: 80 }
          }
          className={modoSelecao && selecionada ? 'ring-2 ring-emerald-500 rounded-xl' : ''}
        >
          {loadingMedia ? (
            <div style={{ width: isSticker ? stickerSize : 200, height: isSticker ? stickerSize : 200, background: 'linear-gradient(90deg, #d1d5db 25%, #e5e7eb 50%, #d1d5db 75%)', backgroundSize: '200% 100%', animation: 'shimmer 1.5s infinite', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Loader2 style={{ width: 24, height: 24, color: '#9ca3af' }} className="animate-spin" />
            </div>
          ) : mediaUrl ? (
            <div className="relative group/img">
              <img
                src={mediaUrl}
                alt="Imagem"
                style={isSticker
                  ? { display: 'block', width: stickerSize, height: stickerSize, objectFit: 'contain', cursor: 'pointer' }
                  : { display: 'block', maxWidth: '100%', height: 'auto', cursor: 'pointer' }
                }
                onError={(e) => { e.target.onerror = null; urlFalhouRef.current = mediaUrl; setMediaUrl(null); }}
                onClick={() => setImagemAberta(true)}
              />
              {!isSticker && (
                <>
                  {/* Hora + status overlay */}
                  <div style={{ position: 'absolute', bottom: 6, right: 6, display: 'flex', alignItems: 'center', gap: 2, background: 'rgba(0,0,0,0.45)', borderRadius: 10, padding: '2px 6px' }}>
                    <span style={{ color: 'rgba(255,255,255,0.95)', fontSize: 11 }}>
                      {format(new Date(mensagem.data_envio || mensagem.created_date), 'HH:mm')}
                    </span>
                    {isVendedor && (
                      statusAtual === 'lida' ? <span style={{ color: '#53bdeb', fontSize: 11, fontWeight: 700 }}>✓✓</span>
                      : statusAtual === 'entregue' ? <span style={{ color: 'rgba(255,255,255,0.85)', fontSize: 11, fontWeight: 700 }}>✓✓</span>
                      : statusAtual === 'enviada' ? <span style={{ color: 'rgba(255,255,255,0.85)', fontSize: 11, fontWeight: 700 }}>✓</span>
                      : null
                    )}
                  </div>
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDownload(mediaUrl, mensagem.arquivo_nome); }}
                    className="absolute top-2 right-2 bg-black/50 hover:bg-black/70 text-white rounded-full p-1.5 opacity-0 group-hover/img:opacity-100 transition-opacity"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          ) : isPacoteFigurinha(mensagem.arquivo_url) ? (
            <div style={{ width: isSticker ? stickerSize : 160, height: isSticker ? stickerSize : 160, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, background: '#e5e7eb', padding: 4, textAlign: 'center' }}>
              <span style={{ fontSize: 16 }}>🎨</span>
              {!isSticker && <span style={{ fontSize: 10, color: '#6b7280' }}>Figurinha indisponível</span>}
            </div>
          ) : (
            <button onClick={handleCarregarMidia} style={{ width: 160, height: 160, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, background: '#e5e7eb', cursor: 'pointer', border: 'none' }}>
              <Download style={{ width: 20, height: 20, color: '#6b7280' }} />
              <span style={{ fontSize: 11, color: '#6b7280' }}>Carregar imagem</span>
            </button>
          )}
          {isSticker && mediaUrl && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 2 }}>
              <span style={{ color: '#8696a0', fontSize: 11 }}>
                {format(new Date(mensagem.data_envio || mensagem.created_date), 'HH:mm')}
              </span>
              {isVendedor && (
                statusAtual === 'lida' ? <span style={{ color: '#53bdeb', fontSize: 11, fontWeight: 700 }}>✓✓</span>
                : statusAtual === 'entregue' ? <span style={{ color: '#8696a0', fontSize: 11, fontWeight: 700 }}>✓✓</span>
                : statusAtual === 'enviada' ? <span style={{ color: '#8696a0', fontSize: 11, fontWeight: 700 }}>✓</span>
                : null
              )}
            </div>
          )}
        </div>
        {imagemAberta && mediaUrl && (
          <ImagemZoom url={mediaUrl} onClose={() => setImagemAberta(false)} onDownload={() => handleDownload(mediaUrl, mensagem.arquivo_nome)} />
        )}
        {isVendedor && atalhoEncaminhar}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" variant="ghost" className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity self-end" disabled={deletando}>
              <MoreVertical className="w-4 h-4 text-slate-400" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align={isVendedor ? "end" : "start"}>
            <DropdownMenuItem onClick={() => onResponder?.(mensagem)}><Reply className="w-4 h-4 mr-2" />Responder</DropdownMenuItem>
            <DropdownMenuItem onClick={() => onEncaminhar?.(mensagem)}><Share2 className="w-4 h-4 mr-2" />Encaminhar</DropdownMenuItem>
            {mediaUrl && (
              <DropdownMenuItem onClick={() => onEditarReenviar?.(mediaUrl)}><Pencil className="w-4 h-4 mr-2" />Editar e reenviar</DropdownMenuItem>
            )}
            {menuExclusao}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    );
  }

  return (
    <div
        data-msg-whatsapp-id={mensagem.whatsapp_message_id || undefined}
        data-msg-id={mensagem.id || undefined}
        data-msg-message-id={mensagem.message_id || mensagem.media_id || undefined}
        className={`relative flex ${isVendedor ? 'justify-end' : 'justify-start'} gap-2 group animate-in fade-in slide-in-from-bottom-2 duration-300 rounded-lg transition-shadow hover:z-20`}
      >
      {modoSelecao && (
        <button
          type="button"
          onClick={() => onToggleSelecao?.(mensagem.id)}
          className="self-center flex-shrink-0 p-1"
          aria-label="Selecionar mensagem"
        >
          {selecionada
            ? <span className="inline-flex items-center justify-center w-5 h-5 rounded-md bg-emerald-600 text-white"><Check className="w-3.5 h-3.5" /></span>
            : <span className="inline-flex items-center justify-center w-5 h-5 rounded-md border-2 border-slate-300 bg-white/80" />}
        </button>
      )}
      {!isVendedor && atalhoEncaminhar}
      <div
        onClick={modoSelecao ? () => onToggleSelecao?.(mensagem.id) : undefined}
        className={`relative max-w-md rounded-2xl shadow-sm ${mensagem.reaction ? 'mb-3 ' : ''}${
          isSticker
            ? 'bg-transparent border-0 shadow-none px-0 py-0'
            : isVendedor
            ? 'bg-[#DCF8C6] text-slate-900 rounded-br-md px-4 py-3'
            : 'bg-white text-slate-900 rounded-bl-md border border-slate-200 px-4 py-3'
        }${modoSelecao ? ' cursor-pointer' : ''}${modoSelecao && selecionada ? ' ring-2 ring-emerald-500' : ''}`}
      >
        {onReagir && !modoSelecao && (
          <div className={`absolute -left-3 -top-3 z-30 transition-all duration-150 ${barReacaoFixa ? 'opacity-100 scale-100' : 'opacity-0 scale-90 group-hover:opacity-100 group-hover:scale-100'}`}>
            <ReacaoRapidaBar
              onReagir={(emoji) => {
                setBarReacaoFixa(false);
                onReagir(mensagem, emoji);
              }}
            />
          </div>
        )}
        {/* Nome do remetente em grupos com avatar */}
        {isGrupo && mensagem.remetente_nome && (
          <div className="flex items-center gap-2 mb-1 cursor-pointer hover:opacity-80 transition-opacity" onClick={() => {
            // Extrair telefone do nome ou participant JID
            const participant = mensagem.remetente_nome;
            if (participant && participant.includes('@s.whatsapp.net')) {
              const tel = participant.replace(/@s\.whatsapp\.net/g, '').replace(/\D/g, '');
              // Aqui seria possível abrir conversa se houver callback
            }
          }}>
            <div className="w-6 h-6 rounded-full bg-gradient-to-br from-blue-400 to-blue-600 flex items-center justify-center flex-shrink-0 text-white text-[10px] font-bold">
              {(mensagem.remetente_nome || '?').charAt(0).toUpperCase()}
            </div>
            <p className={`text-xs font-bold ${isVendedor ? 'text-slate-600' : 'text-blue-600'}`}>
              {mensagem.remetente_nome}
            </p>
          </div>
        )}
        {isVendedor && (
          <div className="flex items-center gap-1.5 mb-1 flex-wrap">
            <span className="text-[10px]">👤</span>
            <p className="text-xs font-semibold opacity-75">
              {mensagem.atendente_nome || mensagem.usuario_nome || 'Atendente'}
            </p>
            {mensagem.provider === 'whatsapp_meta' && (
              <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full bg-black/10 text-slate-700 leading-none">
                <span className="w-1 h-1 rounded-full bg-slate-700 inline-block opacity-90" />
                Meta
              </span>
            )}
          </div>
        )}
        {!isGrupo && !isVendedor && mensagem.usuario_nome && (
          <p className="text-xs font-semibold mb-1 opacity-60">{mensagem.usuario_nome}</p>
        )}
        {/* Citação da mensagem respondida — estilo WhatsApp, clicável para ir até a mensagem original */}
        {mensagem.resposta_para_texto && (
          <div
            onClick={idsMensagemCitada.length ? irParaMensagemCitada : undefined}
            className={`mb-2 rounded-lg overflow-hidden border-l-4 ${idsMensagemCitada.length ? 'cursor-pointer hover:brightness-95' : ''} ${isVendedor ? 'border-green-600/60 bg-black/5' : 'border-blue-500 bg-slate-100'}`}
          >
            <div className={`px-2 pt-1.5 pb-1 ${respostaCitadaMidia ? 'flex items-center gap-2' : ''}`}>
              {respostaCitadaMidia && (
                respostaCitadaMidia.media_type === 'video' ? (
                  <video
                    src={sanitizeUrl(respostaCitadaMidia.media_url)}
                    className="w-12 h-12 rounded object-cover flex-shrink-0 bg-slate-200"
                    muted
                    preload="metadata"
                  />
                ) : (
                  <img
                    src={sanitizeUrl(respostaCitadaMidia.media_url)}
                    alt="Status citado"
                    className="w-12 h-12 rounded object-cover flex-shrink-0 bg-slate-200"
                    loading="lazy"
                  />
                )
              )}
              <div className="min-w-0">
                <p className={`text-[11px] font-semibold truncate ${isVendedor ? 'text-green-800' : 'text-blue-600'}`}>
                  {mensagem.resposta_para_nome || (respostaCitadaMidia?.kind === 'whatsapp_status' ? 'Seu Status' : 'Mensagem')}
                </p>
                <p className={`text-xs truncate mt-0.5 ${isVendedor ? 'text-slate-600' : 'text-slate-500'}`}>
                  {respostaCitadaTexto}
                </p>
              </div>
            </div>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-x-1.5">
          <div className="flex-1 min-w-0">{renderConteudo()}</div>
          {/* Hora + status inline, flutuando para direita como no WhatsApp */}
          <div className="flex items-center gap-0.5 flex-shrink-0 self-end ml-auto" style={{ marginBottom: '-2px' }}>
            <span className={`text-[11px] leading-none ${isVendedor ? 'text-slate-500' : 'text-slate-400'}`} title={format(new Date(mensagem.data_envio || mensagem.created_date), "dd/MM/yyyy 'às' HH:mm", { locale: ptBR })}>
              {format(new Date(mensagem.data_envio || mensagem.created_date), 'HH:mm')}
            </span>
            {isVendedor && (
              <span title={statusAtual}>
                {statusAtual === 'lida' ? (
                  <span className="text-[13px] font-bold leading-none" style={{ color: '#53bdeb', transition: 'color 0.3s' }}>✓✓</span>
                ) : statusAtual === 'entregue' ? (
                  <span className="text-[13px] font-bold leading-none" style={{ color: 'rgba(0,0,0,0.45)', transition: 'color 0.3s' }}>✓✓</span>
                ) : statusAtual === 'enviada' ? (
                  <span className="text-[13px] font-bold leading-none" style={{ color: 'rgba(0,0,0,0.45)', transition: 'color 0.3s' }}>✓</span>
                ) : statusAtual === 'erro' ? (
                  <span className="text-[13px] font-bold leading-none text-red-300" title={mensagem.erro_envio || 'Falha no envio'}>✕</span>
                ) : (
                  <svg className="w-3 h-3 opacity-60 inline" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
                  </svg>
                )}
              </span>
            )}
          </div>
        </div>
        {mensagem.reaction && (
          <span
            className={`absolute -bottom-3 ${isVendedor ? 'right-2' : 'left-2'} min-w-7 h-6 px-1.5 inline-flex items-center justify-center rounded-full border border-slate-200 bg-white text-base leading-none shadow-sm z-10`}
            title="Reação"
            aria-label={`Reação: ${mensagem.reaction}`}
          >
            {mensagem.reaction}
          </span>
        )}
      </div>

      {isVendedor && (mensagem.fila_envio_estado || mensagem.id?.startsWith('tmp_')) && (
        <FilaEnvioBadge mensagem={mensagem} onReenviarEnvio={onReenviarEnvio} onCancelarEnvio={onCancelarEnvio} />
      )}

      {isVendedor && atalhoEncaminhar}

      {onAdicionarNota && !modoSelecao && !mensagem.id?.startsWith('temp_') && (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label="Inserir anotação" title="Inserir anotação"
              className="self-center shrink-0 rounded-full w-7 h-7 flex items-center justify-center text-amber-700 bg-amber-50 hover:bg-amber-200 focus-visible:ring-2 focus-visible:ring-amber-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
              onClick={() => onAdicionarNota(mensagem)}>
              <Plus className="w-4 h-4"/>
            </button>
          </TooltipTrigger>
          <TooltipContent>Inserir anotação</TooltipContent>
        </Tooltip>
      )}
      {/* Menu de ações - aparecer ao hover */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button 
            size="icon" 
            variant="ghost" 
            aria-label="Ações da mensagem"
            className="h-8 w-8 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 data-[state=open]:opacity-100 transition-opacity"
            disabled={deletando}
          >
            <MoreVertical className="w-4 h-4 text-slate-400" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={isVendedor ? "end" : "start"}>
           <DropdownMenuItem onClick={() => onResponder?.(mensagem)}>
             <Reply className="w-4 h-4 mr-2" />
             Responder
           </DropdownMenuItem>
           <DropdownMenuItem onClick={() => onEncaminhar?.(mensagem)}>
             <Share2 className="w-4 h-4 mr-2" />
             Encaminhar
           </DropdownMenuItem>
           {onReagir && (
             <DropdownMenuItem onClick={() => setBarReacaoFixa(true)}>
               <Smile className="w-4 h-4 mr-2" />
               Reagir
             </DropdownMenuItem>
           )}
           {isVendedor && tipoConteudo === 'texto' && onEditar && !mensagem.id?.startsWith('temp_') && (
             <DropdownMenuItem onClick={() => onEditar(mensagem)}>
               <Pencil className="w-4 h-4 mr-2" />
               Editar mensagem
             </DropdownMenuItem>
           )}
           {tipoConteudo === 'imagem' && mediaUrl && (
             <DropdownMenuItem onClick={() => onEditarReenviar?.(mediaUrl)}>
               <FileText className="w-4 h-4 mr-2" />
               Editar e reenviar
             </DropdownMenuItem>
           )}
           <DropdownMenuItem onClick={() => {
             const texto = mensagem.texto || `[${tipoConteudo}]`;
             navigator.clipboard.writeText(texto);
             toast.success('Copiado!');
           }}>
             <Copy className="w-4 h-4 mr-2" />
             Copiar
           </DropdownMenuItem>
           <DropdownMenuItem onClick={() => toast.info('Fixar em breve')}>
             <Pin className="w-4 h-4 mr-2" />
             Fixar
           </DropdownMenuItem>
           {(tipoConteudo === 'audio' || tipoConteudo === 'imagem' || tipoConteudo === 'pdf' || tipoConteudo === 'documento' || tipoConteudo === 'video') && mediaUrl && (
             <DropdownMenuItem onClick={() => {
               handleDownload(mediaUrl, mensagem.arquivo_nome);
             }}>
               <Download className="w-4 h-4 mr-2" />
               Baixar arquivo
             </DropdownMenuItem>
           )}
           {menuExclusao}
         </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}