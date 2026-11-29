import { test } from 'node:test';
import assert from 'node:assert/strict';
import { somar, subtrair, potencia } from '../src/calculadora.js';

test('somar', () => assert.equal(somar(2, 3), 5));
test('subtrair', () => assert.equal(subtrair(5, 3), 2));
test('multiplicar', async () => {
  const { multiplicar } = await import('../src/calculadora.js');
  assert.equal(multiplicar(4, 3), 12);
});
test('potencia', () => assert.equal(potencia(2, 3), 8));
test('media', async () => {
  const { media } = await import('../src/calculadora.js');
  assert.equal(media([2, 4, 6]), 4);
});
test('media de lista vazia', async () => {
  const { media } = await import('../src/calculadora.js');
  assert.throws(() => media([]), { message: 'lista vazia' });
});
