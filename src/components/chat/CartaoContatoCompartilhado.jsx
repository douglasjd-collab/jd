import React from 'react';
import { MessageSquareText, Copy } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { base44 } from '@/api/base44Client';
import { toast } from 'sonner';
import { conexoesAutorizadas, conexaoDapiPadrao, dadosCanalDaConexao } from './escolherConexaoWhatsapp';

const formatarTelefoneContato = (telefone) => {
  const n = String(telefone || '').replace(/\D/g, '');
  if (n.length === 13) return `+${n.slice(0, 2)} (${n.slice(2, 4)}) ${n.slice(4, 9)}-${n.slice(9)}`;
  if (n.length === 12) return `+${n.slice(0, 2)} (${n.slice(2, 4)}) ${n.slice(4, 8)}-${n.slice(8)}`;
  if (n.length === 11) return `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}`;
  if (n.length === 10) return `(${n.slice(0, 2)}) ${n.slice(2, 6)}-${n.slice(6)}`;
  return telefone || '';
};

// O vCard compartilhado às vezes traz o celular sem o nono dígito.
// Gera as variações para localizar a conversa já existente do contato.
const variantesTelefone = (telefone) => {
  const n = String(telefone || '').replace(/\D/g, '');
  const variantes = new Set([n]);
  if (n.length === 12 && n.startsWith('55') && /[6-9]/.test(n[4])) {
    variantes.add(`${n.slice(0, 4)}9${n.slice(4)}`);
  }
  if (n.length === 13 && n.startsWith('55') && n[4] === '9') {
    variantes.add(`${n.slice(0, 4)}${n.slice(5)}`);
  }
  return [...variantes].filter(Boolean);
};

const iniciaisDoNome = (nome) => {
  const partes = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (!partes.length) return '?';
  const primeira = partes[0][0];
  const ultima = partes.length > 1 ? partes[partes.length - 1][0] : '';
  return `${primeira}${ultima}`.toUpperCase();
};

// Cartão de contato compartilhado no WhatsApp: avatar, nome, número com cópia
// e atalho para abrir a conversa no CRM.
export default function CartaoContatoCompartilhado({ contato, user }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const numLimpo = String(contato?.telefone || '').replace(/\D/g, '');
  const telFormatado = formatarTelefoneContato(contato?.telefone);

  const copiarNumero = async () => {
    if (!telFormatado) return;
    try {
      await navigator.clipboard.writeText(telFormatado);
      toast.success('Número copiado');
    } catch {
      toast.error('Não foi possível copiar o número');
    }
  };

  const abrirConversa = async () => {
    if (!numLimpo) return;
    try {
      const variantes = variantesTelefone(numLimpo);
      const canais = await conexoesAutorizadas(user?.empresa_id);
      const ids = new Set(canais.map(c => c.id));
      const convs = await base44.entities.ConversaWhatsapp.filter(
        { cliente_telefone: { $in: variantes }, empresa_id: user?.empresa_id },
        '-data_ultima_mensagem'
      );
      const permitidas = convs.filter(c => ids.has(c.connection_id));
      if (permitidas.length > 0) {
        // Prefere a conversa que já tem histórico, não uma vazia criada antes
        const alvo = permitidas.find(c => c.data_ultima_mensagem) || permitidas[0];
        // Navegação interna: abre a conversa sem recarregar a página
        navigate('/BatePapo', { state: { atendimentoConversaId: alvo.id } });
        return;
      }
      const conexao = conexaoDapiPadrao(canais);
      if (!conexao) return toast.error('Nenhum canal autorizado para iniciar a conversa.');
      const novaConv = await base44.entities.ConversaWhatsapp.create({
        empresa_id: user?.empresa_id,
        // Salva sempre no formato completo (com o nono dígito)
        cliente_telefone: variantes.sort((a, b) => b.length - a.length)[0] || numLimpo,
        cliente_nome: contato?.displayName,
        status: 'ativa',
        // Entra no topo da lista do Bate-papo (ordenada pela última mensagem)
        data_ultima_mensagem: new Date().toISOString(),
        ...dadosCanalDaConexao(conexao),
      });
      queryClient.invalidateQueries({ queryKey: ['conversas-whatsapp', user?.empresa_id] });
      navigate('/BatePapo', { state: { atendimentoConversaId: novaConv.id } });
    } catch {
      toast.error('Erro ao abrir conversa');
    }
  };

  return (
    <div className="w-[210px] max-w-full">
      <div className="flex items-center gap-2 px-1 py-2">
        <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 ring-1 ring-emerald-200 flex items-center justify-center font-bold text-sm flex-shrink-0">
          {iniciaisDoNome(contato?.displayName)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-[13.5px] leading-tight text-slate-900 truncate">
            {contato?.displayName}
          </p>
          {telFormatado && (
            <button
              type="button"
              onClick={copiarNumero}
              title="Copiar número"
              className="group inline-flex items-center gap-1.5 max-w-full mt-0.5"
            >
              <span className="text-[12px] text-slate-500 truncate">{telFormatado}</span>
              <Copy className="w-3 h-3 text-slate-400 group-hover:text-emerald-600 flex-shrink-0" />
            </button>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={abrirConversa}
        disabled={!numLimpo}
        className="w-full flex items-center justify-center gap-2 rounded-full border border-black/10 px-3 py-2 text-[13px] font-semibold text-slate-900 hover:bg-emerald-50 active:bg-emerald-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <MessageSquareText aria-hidden="true" className="w-4 h-4" />
        Enviar mensagem
      </button>
    </div>
  );
}