import React, { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Loader2 } from 'lucide-react';

// Formata DDD + número: 87 98127-5628 (celular) ou 87 8127-5628 (fixo)
const formatarTelefone = (digitos) => {
  const d = String(digitos || '').replace(/\D/g, '').slice(0, 11);
  if (d.length <= 2) return d;
  const ddd = d.slice(0, 2);
  const resto = d.slice(2);
  if (resto.length <= 4) return `${ddd} ${resto}`;
  if (resto.length <= 8) return `${ddd} ${resto.slice(0, 4)}-${resto.slice(4)}`;
  return `${ddd} ${resto.slice(0, 5)}-${resto.slice(5)}`;
};

export default function NovaConversaModal({ open, onOpenChange, onCriar, isLoading }) {
  const [telefone, setTelefone] = useState('');
  const [nome, setNome] = useState('');

  const digitos = telefone.replace(/\D/g, '');
  const valido = digitos.length >= 10;

  const handleSubmit = (e) => {
    e.preventDefault();

    if (!valido) {
      return;
    }

    // Limpar e formatar: +55 + DDD + Número
    const telefoneCompleto = `55${digitos}`;

    onCriar({
      telefone: telefoneCompleto,
      nome: nome || `Cliente ${formatarTelefone(digitos)}`
    });

    // Limpar campos
    setTelefone('');
    setNome('');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Nova Conversa WhatsApp</DialogTitle>
          <DialogDescription>
            Inicie uma nova conversa informando o número do cliente
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label className="mb-2 block">Nome do Cliente (opcional)</Label>
            <Input
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              placeholder="Ex: João Silva"
              disabled={isLoading}
            />
          </div>

          <div className="flex gap-3">
            <div className="w-20 flex-shrink-0">
              <Label className="mb-2 block text-xs text-slate-500">País</Label>
              <Input
                value="+55"
                readOnly
                className="bg-slate-100 font-semibold text-center"
              />
            </div>
            <div className="flex-1">
              <Label className="mb-2 block text-xs text-slate-500">Telefone com DDD</Label>
              <Input
                value={formatarTelefone(telefone)}
                onChange={(e) => setTelefone(e.target.value.replace(/\D/g, '').slice(0, 11))}
                placeholder="87 98127-5628"
                inputMode="numeric"
                required
                disabled={isLoading}
              />
            </div>
          </div>

          {valido && (
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-3">
              <p className="text-xs text-blue-900 font-semibold">
                Número completo: +55 {formatarTelefone(digitos)}
              </p>
            </div>
          )}

          <div className="flex gap-2 justify-end pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isLoading}
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              disabled={!valido || isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Criando...
                </>
              ) : (
                'Iniciar Conversa'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}