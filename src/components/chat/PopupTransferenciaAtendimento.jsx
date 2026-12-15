import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { base44 } from '@/api/base44Client';
import { createPageUrl } from '@/utils';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { ArrowRightLeft, BellRing, Clock, Phone, UserRound } from 'lucide-react';

const formatarQuando = (iso) => {
  if (!iso) return '';
  const data = new Date(iso);
  if (Number.isNaN(data.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(data);
};

// Aviso imediato de atendimento transferido: aparece em qualquer tela do CRM
// com os dois botões obrigatórios (Atender agora / Atender depois).
export default function PopupTransferenciaAtendimento({ user }) {
  const navigate = useNavigate();
  const [avisos, setAvisos] = useState([]);
  const [processando, setProcessando] = useState('');
  const buscando = useRef(false);

  const buscar = useCallback(async () => {
    if (buscando.current) return;
    buscando.current = true;
    try {
      const { data } = await base44.functions.invoke('avisosTransferenciaAtendimento', { acao: 'listar' });
      setAvisos(Array.isArray(data?.avisos) ? data.avisos : []);
    } catch {
      // Sem resposta do servidor: mantém o que já está na tela.
    } finally {
      buscando.current = false;
    }
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    void buscar();
    const off = base44.entities.AvisoTransferenciaAtendimento.subscribe((event) => {
      if (event?.type === 'delete') {
        setAvisos((lista) => lista.filter((a) => a.id !== event.id));
        return;
      }
      if (event?.data?.destino_user_id !== user.id) return;
      void buscar();
    });
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') void buscar();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    const intervalo = window.setInterval(buscar, 30000);
    return () => {
      off?.();
      document.removeEventListener('visibilitychange', aoVoltar);
      window.clearInterval(intervalo);
    };
  }, [user?.id, buscar]);

  const aviso = avisos[0];

  const responder = async (resposta) => {
    if (!aviso || processando) return;
    setProcessando(aviso.id);
    try {
      const { data } = await base44.functions.invoke('avisosTransferenciaAtendimento', {
        acao: 'responder',
        aviso_id: aviso.id,
        resposta,
      });
      if (data?.error) throw new Error(data.error);
      setAvisos((lista) => lista.filter((a) => a.id !== aviso.id));
      if (resposta === 'atender_agora') {
        navigate(createPageUrl('BatePapo'), {
          state: { atendimentoConversaId: data?.conversa_id || aviso.conversa_id },
        });
      } else {
        toast.message('A conversa continua na sua lista aguardando atendimento.');
      }
    } catch (e) {
      toast.error(e?.response?.data?.error || e?.message || 'Não foi possível registrar sua resposta');
    } finally {
      setProcessando('');
    }
  };

  if (!aviso) return null;

  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent
        showCloseButton={false}
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
        className="max-w-md gap-0 p-0"
      >
        <div className="flex items-start gap-3 rounded-t-lg bg-[#10353C] px-5 py-4 text-white">
          <div className="mt-0.5 rounded-full bg-white/15 p-2">
            <BellRing className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-semibold leading-tight">Atendimento transferido para você</h2>
            <p className="mt-1 text-xs text-white/70">
              {avisos.length > 1 ? `1 de ${avisos.length} avisos pendentes` : 'Confirme para iniciar o atendimento'}
            </p>
          </div>
        </div>

        <div className="space-y-3 px-5 py-5">
          <div className="flex items-start gap-3">
            <UserRound className="mt-0.5 h-4 w-4 text-slate-400" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-800">
                {aviso.cliente_nome || 'Contato sem nome'}
              </p>
              {aviso.cliente_telefone && (
                <p className="flex items-center gap-1 text-xs text-slate-500">
                  <Phone className="h-3 w-3" /> {aviso.cliente_telefone}
                </p>
              )}
            </div>
          </div>

          {aviso.ultima_mensagem && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 line-clamp-3">
              “{aviso.ultima_mensagem}”
            </p>
          )}

          <div className="space-y-1 text-xs text-slate-500">
            {aviso.transferido_por_nome && (
              <p className="flex items-center gap-1">
                <ArrowRightLeft className="h-3 w-3" /> Transferido por {aviso.transferido_por_nome}
              </p>
            )}
            {aviso.criado_em && (
              <p className="flex items-center gap-1">
                <Clock className="h-3 w-3" /> {formatarQuando(aviso.criado_em)}
              </p>
            )}
          </div>

          <div className="grid gap-2 pt-1">
            <Button
              className="h-11 w-full bg-emerald-600 text-white hover:bg-emerald-700"
              disabled={!!processando}
              onClick={() => responder('atender_agora')}
            >
              {processando ? 'Abrindo...' : 'Atender agora'}
            </Button>
            <Button
              variant="outline"
              className="h-11 w-full"
              disabled={!!processando}
              onClick={() => responder('atender_depois')}
            >
              Atender depois
            </Button>
          </div>

          <p className="text-center text-[11px] leading-relaxed text-slate-400">
            Atender depois mantém a conversa aguardando atendimento na sua lista.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}