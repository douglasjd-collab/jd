import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Users, Check, X, UserPlus, CalendarClock } from 'lucide-react';
import { toast } from 'sonner';
import CardSecao from './CardSecao';
import {
  deInputBrasilia,
  formatarRetorno,
  paraInputBrasilia,
} from '@/components/funil/financiamentoCampos';

export default function FinResponsaveisSecao({ oportunidade, colaboradores = [], onUpdate, mostrarAviso30min = true }) {
  const [adicionando, setAdicionando] = useState(false);
  const [novoId, setNovoId] = useState('');
  const [retorno, setRetorno] = useState(() => paraInputBrasilia(oportunidade?.proximo_retorno_em));
  const [aviso30, setAviso30] = useState(oportunidade?.fin_aviso_30min !== false);
  const [salvando, setSalvando] = useState(false);

  let ids = [];
  try { ids = oportunidade?.responsaveis_ids ? JSON.parse(oportunidade.responsaveis_ids) : []; } catch { ids = []; }
  const principal = colaboradores.find((c) => c.id === oportunidade?.vendedor_id);
  const adicionais = colaboradores.filter((c) => ids.includes(c.id) && c.id !== oportunidade?.vendedor_id);

  const gravarResponsaveis = async (novosIds) => {
    const unicos = [...new Set(novosIds)];
    await onUpdate(oportunidade.id, {
      responsaveis_ids: JSON.stringify(unicos),
      responsaveis_nomes: JSON.stringify(colaboradores.filter((c) => unicos.includes(c.id)).map((c) => c.nome)),
      responsaveis_fotos: JSON.stringify(colaboradores.filter((c) => unicos.includes(c.id)).map((c) => c.foto_perfil || '')),
    });
  };

  const adicionar = async () => {
    if (!novoId) return;
    await gravarResponsaveis([...ids, novoId]);
    toast.success('Responsável adicionado');
    setNovoId('');
    setAdicionando(false);
  };

  const remover = async (id) => {
    await gravarResponsaveis(ids.filter((i) => i !== id));
    toast.success('Responsável removido');
  };

  const salvarPrevisao = async () => {
    const iso = deInputBrasilia(retorno);
    if (retorno && !iso) { toast.error('Data de retorno inválida.'); return; }
    setSalvando(true);
    try {
      const diaBrasilia = iso
        ? new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date(iso))
        : '';
      await onUpdate(oportunidade.id, {
        proximo_retorno_em: iso || null,
        data_fechamento_prevista: diaBrasilia || null,
        fin_aviso_30min: aviso30,
      });
      toast.success(iso ? 'Previsão de retorno salva' : 'Previsão de retorno removida');
    } finally {
      setSalvando(false);
    }
  };

  const confirmarDataAntiga = () => {
    // Registro antigo (só data): confirma às 09:00 de Brasília, virando um retorno com hora.
    if (!oportunidade?.data_fechamento_prevista) return;
    setRetorno(paraInputBrasilia(`${oportunidade.data_fechamento_prevista}T09:00:00-03:00`));
    toast.info('Confirme e salve para ativar as notificações.');
  };

  return (
    <CardSecao
      title="Responsáveis e previsão"
      icon={Users}
      cor="purple"
      acao={<Button size="sm" className="h-7 text-xs bg-[#1e3a5f] gap-1" onClick={salvarPrevisao} disabled={salvando}><Check className="w-3 h-3" /> Salvar</Button>}
    >
      <div className="flex items-center gap-2">
        {principal?.foto_perfil ? (
          <img src={principal.foto_perfil} alt="" className="w-9 h-9 rounded-full object-cover flex-shrink-0" />
        ) : (
          <div className="w-9 h-9 rounded-full bg-[#1e3a5f] text-white font-bold text-xs flex items-center justify-center flex-shrink-0">
            {(principal?.nome || oportunidade?.vendedor_nome || '?').charAt(0).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-xs text-slate-800 truncate">{principal?.nome || oportunidade?.vendedor_nome || '—'}</p>
          <p className="text-[11px] text-slate-400">Responsável principal</p>
        </div>
      </div>

      {adicionais.map((c) => (
        <div key={c.id} className="flex items-center gap-2 pt-1.5 border-t">
          {c.foto_perfil ? (
            <img src={c.foto_perfil} alt="" className="w-8 h-8 rounded-full object-cover flex-shrink-0" />
          ) : (
            <div className="w-8 h-8 rounded-full bg-slate-400 text-white font-bold text-[11px] flex items-center justify-center flex-shrink-0">
              {(c.nome || '?').charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="font-medium text-xs text-slate-800 truncate">{c.nome}</p>
            <p className="text-[11px] text-slate-400 capitalize">{c.perfil}</p>
          </div>
          <button onClick={() => remover(c.id)} className="text-slate-400 hover:text-red-500" title="Remover"><X className="w-3.5 h-3.5" /></button>
        </div>
      ))}

      <div className="pt-1.5 border-t">
        {adicionando ? (
          <div className="flex gap-1.5">
            <Select value={novoId} onValueChange={setNovoId}>
              <SelectTrigger className="h-7 text-xs flex-1"><SelectValue placeholder="Selecionar..." /></SelectTrigger>
              <SelectContent>
                {colaboradores.filter((c) => c.id !== oportunidade?.vendedor_id && !ids.includes(c.id)).map((c) => (
                  <SelectItem key={c.id} value={c.id} className="text-xs">{c.nome}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button size="sm" className="h-7 px-2 bg-[#1e3a5f]" onClick={adicionar} disabled={!novoId}><Check className="w-3 h-3" /></Button>
            <Button size="sm" variant="outline" className="h-7 px-2" onClick={() => { setAdicionando(false); setNovoId(''); }}><X className="w-3 h-3" /></Button>
          </div>
        ) : (
          <button onClick={() => setAdicionando(true)} className="flex items-center gap-1 text-[11px] text-purple-600 hover:text-purple-800 font-medium">
            <UserPlus className="w-3 h-3" /> Adicionar responsável
          </button>
        )}
      </div>

      <div className="pt-3 border-t space-y-2">
        <Label htmlFor="proximo_retorno" className="text-xs flex items-center gap-1">
          <CalendarClock className="w-3.5 h-3.5 text-purple-500" /> Próximo retorno (Brasília)
        </Label>
        <Input
          id="proximo_retorno"
          type="datetime-local"
          value={retorno}
          onChange={(e) => setRetorno(e.target.value)}
          className="h-9 text-xs"
        />
        {oportunidade?.proximo_retorno_em ? (
          <p className="text-[11px] text-slate-500">
            {mostrarAviso30min
              ? `Agendado para ${formatarRetorno(oportunidade.proximo_retorno_em)}. Os responsáveis são avisados na hora e, se marcado, 30 minutos antes.`
              : `Agendado para ${formatarRetorno(oportunidade.proximo_retorno_em)}.`}
          </p>
        ) : oportunidade?.data_fechamento_prevista ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 p-2">
            <p className="text-[11px] text-amber-800">
              Registro antigo com data ({oportunidade.data_fechamento_prevista.split('-').reverse().join('/')}) e sem hora. As notificações só começam depois da confirmação.
            </p>
            <Button size="sm" variant="outline" className="h-6 text-[11px] mt-1.5" onClick={confirmarDataAntiga}>Confirmar horário</Button>
          </div>
        ) : (
          <p className="text-[11px] text-slate-500">Sem previsão de retorno.</p>
        )}
        {mostrarAviso30min && (
          <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
            <Checkbox checked={aviso30} onCheckedChange={(v) => setAviso30(v === true)} />
            Avisar 30 minutos antes
          </label>
        )}
      </div>
    </CardSecao>
  );
}