import { test } from 'node:test';
import assert from 'node:assert/strict';
import { somar, subtrair, dividir } from '../src/calculadora.js';

test('somar', () => assert.equal(somar(2, 3), 5));
test('subtrair', () => assert.equal(subtrair(5, 3), 2));
test('dividir', () => assert.equal(dividir(6, 3), 2));
