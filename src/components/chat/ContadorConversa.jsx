import React from 'react';
import { Clock } from 'lucide-react';

/**
 * Os dois estados do cartão da conversa, mutuamente exclusivos:
 *
 * - badge verde numérico: quantidade real de mensagens recebidas que este
 *   usuário ainda não visualizou no CRM;
 * - relógio laranja com texto discreto: nada não visualizado, mas o cliente
 *   continua aguardando resposta humana.
 *
 * Ambos ocupam a mesma altura de 20px, então o cartão não cresce em nenhum
 * dos estados.
 */
export default function ContadorConversa({ naoVisualizadas, pendente = false, verde = false, leituraConfirmada = false }) {
  if (naoVisualizadas > 0) {
    return (
      <span
        className="jd-chat-badge"
        title={`${naoVisualizadas} ${naoVisualizadas === 1 ? 'mensagem não visualizada' : 'mensagens não visualizadas'}`}
      >
        {naoVisualizadas > 99 ? '99+' : naoVisualizadas}
      </span>
    );
  }

  if (verde) {
    return <span className="jd-chat-badge" title="Nova mensagem recebida; atualizando a contagem" aria-label="Nova mensagem, contagem em atualização" />;
  }
  if (!pendente || !leituraConfirmada) return null;

  return (
    <span className="jd-chat-aguardando" title="Cliente aguardando resposta">
      <Clock className="jd-chat-aguardando-icone" aria-hidden="true" />
      <span className="jd-chat-aguardando-texto">Aguardando resposta</span>
    </span>
  );
}