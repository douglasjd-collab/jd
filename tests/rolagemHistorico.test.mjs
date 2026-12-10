import test from 'node:test';
import assert from 'node:assert/strict';
import { controlarHistorico } from '../src/components/chat/rolagemHistorico.js';

function painel(quantidade = 20) {
  let topo = 0;
  const linhas = Array.from({ length: quantidade }, (_, i) => ({ id: String(i), altura: 40 }));
  return {
    linhas,
    clientHeight: 160,
    get scrollHeight() { return linhas.reduce((h, m) => h + m.altura, 0); },
    get scrollTop() { return topo; },
    set scrollTop(n) { topo = Math.max(0, Math.min(n, this.scrollHeight - this.clientHeight)); },
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll() {
      let y = -topo;
      return linhas.map(m => {
        const top = y;
        y += m.altura;
        return { dataset: { msgId: m.id }, getBoundingClientRect: () => ({ top, bottom: top + m.altura }) };
      });
    },
  };
}

test('Sandro abre na última mensagem, inclusive após carregar mídia', () => {
  const p = painel();
  const c = controlarHistorico(p, new Map(), 'canal/Sandro');
  c.atualizar('audio-11h50');
  assert.equal(p.scrollTop, 640);
  p.linhas[0].altura += 400;
  c.alinhar();
  assert.equal(p.scrollTop, 1040);
});

test('preserva a mensagem durante leitura, paginação e troca de cliente', () => {
  const p = painel(), posicoes = new Map();
  const c = controlarHistorico(p, posicoes, 'A/Sandro');
  c.atualizar('19');
  p.scrollTop = 85;
  c.registrarRolagem();
  p.linhas.push({ id: '20', altura: 40 });
  c.atualizar('20');
  assert.equal(p.scrollTop, 85);
  p.linhas.unshift({ id: 'anterior', altura: 90 });
  c.alinhar();
  assert.equal(p.scrollTop, 175);
  controlarHistorico(p, posicoes, 'B/outro').atualizar('20');
  assert.equal(p.scrollTop, p.scrollHeight - 160);
  controlarHistorico(p, posicoes, 'A/Sandro').atualizar('20');
  assert.equal(p.scrollTop, 175);
  const reaberto = controlarHistorico(p, posicoes, 'A/Sandro');
  reaberto.atualizar('20', false);
  p.linhas.push({ id: '21', altura: 55 });
  reaberto.atualizar('21');
  assert.equal(p.scrollTop, p.scrollHeight - 160);
});

test('busca tem prioridade e a seta volta ao fim', () => {
  const p = painel(), c = controlarHistorico(p, new Map(), 'A/Gero');
  c.atualizar('19');
  c.iniciarNavegacao();
  p.scrollTop = 42;
  c.alinhar();
  c.registrarRolagem();
  assert.equal(p.scrollTop, 42);
  c.irAoFim();
  assert.equal(p.scrollTop, 640);
});
