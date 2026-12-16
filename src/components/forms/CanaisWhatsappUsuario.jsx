import React, { useCallback, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { nivelEfetivo, montarPlano, rotuloNivel, perfilTemAcessoPadrao, NIVEIS_WHATSAPP } from './canaisWhatsappHelper';
import ExcluirCanalWhatsappButton from './ExcluirCanalWhatsappButton';

// Canais de WhatsApp liberados para o usuário. Grava direto na permissão por
// colaborador e conexão (mesma base usada pelo Bate-papo), permitindo liberar
// um ou vários canais e bloquear os demais. Vendedor e parceiro começam com
// todos desmarcados; colaboradores e administradores, com todos liberados.
export default function CanaisWhatsappUsuario({ colaboradorId, empresaId, perfil, podeEditar = true, podeExcluir = false, onSelecaoChange }) {
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [conexoes, setConexoes] = useState([]);
  const [mapa, setMapa] = useState({});
  const [responsaveis, setResponsaveis] = useState({});
  const [erro, setErro] = useState('');

  const liberadoPorPadrao = perfilTemAcessoPadrao(perfil);
  const semRegistros = Object.keys(mapa).length === 0;
  const irrestrito = semRegistros && liberadoPorPadrao;

  const publicarSelecao = useCallback((lista, mapaAtual) => {
    if (!onSelecaoChange) return;
    const livre = Object.keys(mapaAtual).length === 0 && liberadoPorPadrao;
    onSelecaoChange({
      conexoes: lista.map((c) => c.id),
      niveis: Object.fromEntries(lista.map((c) => [c.id, nivelEfetivo(mapaAtual, c.id, livre)])),
      inicializar: Object.keys(mapaAtual).length === 0,
    });
  }, [onSelecaoChange, liberadoPorPadrao]);

  const carregar = useCallback(async () => {
    if (!empresaId) return;
    setCarregando(true);
    setErro('');
    try {
      // Antes de mostrar as permissões, reconcilia canais novos e removidos na D-API.
      // Falha de sincronização não impede a edição das permissões já disponíveis.
      try {
        const sync = await base44.functions.invoke('sincronizarConexoesDapi', { empresa_id: empresaId });
        if (sync?.data?.error) console.warn('Sincronização D-API:', sync.data.error);
      } catch (syncError) {
        console.warn('Sincronização D-API indisponível:', syncError);
      }
      const { data } = await base44.functions.invoke('permissoesWhatsapp', { modo: 'matriz', empresa_id: empresaId });
      if (data?.error) throw new Error(data.error);
      const lista = data?.conexoes || [];
      const proximoMapa = {};
      const proximosResponsaveis = {};
      (data?.permissoes || [])
        .filter((p) => p.colaborador_id === colaboradorId)
        .forEach((p) => {
          if (proximoMapa[p.connection_id]) return;
          proximoMapa[p.connection_id] = p.nivel_acesso;
          proximosResponsaveis[p.connection_id] = p.responsavel_padrao === true;
        });
      setConexoes(lista);
      setMapa(proximoMapa);
      setResponsaveis(proximosResponsaveis);
      publicarSelecao(lista, proximoMapa);
    } catch (e) {
      setErro(e?.response?.data?.error || e.message || 'Não foi possível carregar os canais de WhatsApp.');
    } finally {
      setCarregando(false);
    }
  }, [empresaId, colaboradorId, publicarSelecao]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const alterarNivel = async (conexao, novoNivel) => {
    if (!podeEditar || salvando || carregando) return;
    const { desejado, plano } = montarPlano({ conexoes, mapa, alvoId: conexao.id, novoNivel, liberadoPorPadrao });
    setMapa(desejado);
    publicarSelecao(conexoes, desejado);
    // Novo usuário: a seleção é aplicada quando o convite for concluído.
    if (!colaboradorId) return;

    setSalvando(true);
    try {
      for (const item of plano) {
        const { data } = await base44.functions.invoke('permissoesWhatsapp', {
          modo: 'salvar',
          empresa_id: empresaId,
          colaborador_id: colaboradorId,
          connection_id: item.connection_id,
          nivel_acesso: item.nivel_acesso,
          responsavel_padrao: ['sem_acesso', 'transferidas'].includes(item.nivel_acesso) ? false : responsaveis[item.connection_id] === true,
        });
        if (data?.error) throw new Error(data.error);
      }
      toast.success('Canais de WhatsApp atualizados');
    } catch (e) {
      toast.error(e?.response?.data?.error || e.message || 'Não foi possível salvar os canais');
      await carregar();
    } finally {
      setSalvando(false);
    }
  };

  if (carregando) {
    return (
      <p className="flex items-center gap-2 py-2 text-xs text-slate-500">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando canais...
      </p>
    );
  }

  if (erro) {
    return <p className="py-2 text-xs text-red-600">{erro}</p>;
  }

  if (!empresaId) {
    return <p className="py-2 text-xs text-slate-500">Selecione a empresa para ver os canais disponíveis.</p>;
  }

  if (conexoes.length === 0) {
    return <p className="py-2 text-xs text-slate-500">Nenhum canal de WhatsApp cadastrado nesta empresa.</p>;
  }

  return (
    <div className="space-y-2">
      {irrestrito && (
        <p className="text-[11px] text-amber-700">
          Este usuário tem acesso a todos os canais por padrão.
        </p>
      )}
      {semRegistros && !liberadoPorPadrao && (
        <p className="text-[11px] text-slate-500">
          Este perfil não tem acesso por padrão. Marque os canais que ele pode atender.
        </p>
      )}
      <div className="space-y-1.5">
        {conexoes.map((conexao) => {
          const nivel = nivelEfetivo(mapa, conexao.id, irrestrito);
          const liberado = nivel !== 'sem_acesso';
          return (
            <div
              key={conexao.id}
              className={`flex items-center gap-2 rounded-md border px-2.5 py-2 transition-colors ${
                liberado ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-slate-50'
              }`}
            >
              {!colaboradorId && (
                <Checkbox
                  id={`canal-${conexao.id}`}
                  aria-label={conexao.nome || 'Canal WhatsApp'}
                  checked={liberado}
                  disabled={!podeEditar || salvando}
                  onCheckedChange={(v) => alterarNivel(conexao, v === true ? 'todas' : 'sem_acesso')}
                />
              )}
              <Smartphone className={`h-3.5 w-3.5 shrink-0 ${liberado ? 'text-emerald-600' : 'text-slate-400'}`} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs font-medium text-slate-800">
                  {conexao.nome || conexao.session_id || 'Canal WhatsApp'}
                </span>
                <span className="block truncate text-[11px] text-slate-500">
                  {conexao.phone_number || conexao.session_id || ''}
                </span>
              </span>
              {colaboradorId ? (
                <Select
                  value={nivel}
                  onValueChange={(valor) => alterarNivel(conexao, valor)}
                  disabled={!podeEditar || salvando}
                >
                  <SelectTrigger
                    aria-label={`Nível de acesso a ${conexao.nome || conexao.session_id}`}
                    className={`h-7 w-[135px] shrink-0 border-slate-200 text-[11px] ${nivel === 'transferidas'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-white'}`}
                  >
                    <SelectValue>{rotuloNivel(nivel)}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(NIVEIS_WHATSAPP).map(([valor, rotulo]) => (
                      <SelectItem key={valor} value={valor}>
                        {valor === 'transferidas' ? 'Acesso parcial · Só conversas transferidas' : rotulo}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Badge variant="secondary" className="shrink-0 text-[10px]">{rotuloNivel(nivel)}</Badge>
              )}
              {podeExcluir && (
                <ExcluirCanalWhatsappButton conexao={conexao} onExcluido={carregar} />
              )}
            </div>
          );
        })}
      </div>
      {!colaboradorId && (
        <p className="text-[11px] text-slate-500">
          A seleção será aplicada automaticamente quando o convite for concluído.
        </p>
      )}
    </div>
  );
}