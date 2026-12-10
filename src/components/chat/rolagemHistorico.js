export function controlarHistorico(viewport, posicoes, chave) {
  const salva = posicoes.get(chave);
  let ancora = salva?.ancora;
  let ultima;
  let seguir = !ancora;
  let restaurando = !!ancora;
  let navegando = false;
  let topoAplicado = viewport.scrollTop;

  const guardar = () => {
    if (ultima) posicoes.set(chave, { ultima, ancora });
  };
  const baloes = () => Array.from(viewport.querySelectorAll('[data-msg-id]'));
  const deslocamento = el => el.getBoundingClientRect().top - viewport.getBoundingClientRect().top;

  function alinhar() {
    if (navegando) return;
    if (seguir) viewport.scrollTop = viewport.scrollHeight;
    else if (ancora) {
      const el = baloes().find(el => el.dataset.msgId === ancora.id);
      if (el) viewport.scrollTop += deslocamento(el) - ancora.offset;
    }
    topoAplicado = viewport.scrollTop;
  }

  function irAoFim() {
    seguir = true;
    restaurando = navegando = false;
    ancora = undefined;
    alinhar();
    guardar();
  }

  function atualizar(id, sincronizado = true) {
    if (!id) return;
    ultima = id;
    if (restaurando && sincronizado && salva.ultima !== id) irAoFim();
    else alinhar();
    if (sincronizado) restaurando = false;
    guardar();
  }

  function iniciarNavegacao() {
    restaurando = false;
    navegando = true;
  }

  function registrarRolagem() {
    if (!navegando && Math.abs(viewport.scrollTop - topoAplicado) < 1) return;
    navegando = restaurando = false;
    seguir = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 4;
    const el = !seguir && baloes().find(el => el.getBoundingClientRect().bottom > viewport.getBoundingClientRect().top);
    ancora = el ? { id: el.dataset.msgId, offset: deslocamento(el) } : undefined;
    topoAplicado = viewport.scrollTop;
    guardar();
  }
  return { alinhar, atualizar, irAoFim, iniciarNavegacao, registrarRolagem };
}
