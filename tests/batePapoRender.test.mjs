import {test} from 'node:test';
import assert from 'node:assert/strict';
import { ESLint } from 'eslint';

test('Bate-papo não pode acessar variáveis inexistentes na renderização dos cards',async()=>{
  const lint=new ESLint({overrideConfig:{rules:{'no-undef':'error'}}});
  const [resultado]=await lint.lintFiles(['src/pages/BatePapo.jsx']);
  assert.deepEqual(resultado.messages.filter(m=>m.ruleId==='no-undef').map(m=>`${m.line}: ${m.message}`),[]);
});
