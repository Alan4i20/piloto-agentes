// Rode com: node --test .github/scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidir, corDoPR, ehSensivel, CONFIG } from './porteiro.mjs';

const SHA = 'abc123';
const ok = [{ name: 'testes', status: 'completed', conclusion: 'success' }];
const aprovIA = (modelo = 'claude-opus-5-5', sha = SHA) => ({ user: 'claude[bot]', state: 'APPROVED', commit_id: sha, body: `ok\n\nmodelo: ${modelo}` });
const base = (extra = {}) => ({
  autor: CONFIG.bot, rotulos: ['risco:verde'], linhas: 120, arquivos: ['src/app.js'],
  headSha: SHA, reviews: [aprovIA()], checks: ok, ...extra,
});

test('verde com testes e revisão IA aprovada: merge', () => {
  assert.equal(decidir(base()).resultado, 'merge');
});

test('autor desconhecido: bloqueado', () => {
  assert.equal(decidir(base({ autor: 'estranho' })).resultado, 'bloqueado');
});

test('sem rótulo de risco vira vermelho e espera o Alan', () => {
  const d = decidir(base({ rotulos: [], reviews: [aprovIA('claude-fable-5-2')] }));
  assert.equal(d.cor, 'vermelho');
  assert.equal(d.resultado, 'espera-alan');
});

test('verde acima de 400 linhas vira amarelo e ainda faz merge', () => {
  const d = decidir(base({ linhas: 500 }));
  assert.equal(d.cor, 'amarelo');
  assert.equal(d.resultado, 'merge');
});

test('acima de 800 linhas vira vermelho', () => {
  assert.equal(corDoPR({ rotulos: ['risco:verde'], linhas: 900, arquivos: [] }).cor, 'vermelho');
});

test('arquivo sensível vira vermelho mesmo com rótulo verde', () => {
  for (const a of ['.github/workflows/ci.yml', 'AGENTS.md', 'db/migrations/001.sql', 'web/.env.local', '.github/scripts/porteiro.mjs']) {
    assert.equal(corDoPR({ rotulos: ['risco:verde'], linhas: 5, arquivos: [a] }).cor, 'vermelho', a);
  }
});

test('arquivo comum não é sensível', () => {
  assert.equal(ehSensivel('src/components/Header.jsx', CONFIG.sensiveis), false);
  assert.equal(ehSensivel('docs/AGENTS-notas.md', CONFIG.sensiveis), false);
});

test('vermelho com aprovação do Alan no último commit e revisão Fable: merge', () => {
  const d = decidir(base({
    rotulos: ['risco:vermelho'],
    reviews: [aprovIA('claude-fable-5-2'), { user: 'Alan4i20', state: 'APPROVED', commit_id: SHA, body: '' }],
  }));
  assert.equal(d.resultado, 'merge');
});

test('aprovação do Alan em commit antigo não vale', () => {
  const d = decidir(base({
    rotulos: ['risco:vermelho'],
    reviews: [{ user: 'Alan4i20', state: 'APPROVED', commit_id: 'velho', body: '' }, aprovIA('claude-fable-5-2')],
  }));
  assert.equal(d.resultado, 'espera-alan');
});

test('vermelho revisado só por Opus: aguarda revisão mais forte', () => {
  const d = decidir(base({ rotulos: ['risco:vermelho'], reviews: [aprovIA('claude-opus-5-5')] }));
  assert.equal(d.resultado, 'aguardando');
});

test('revisão IA feita por Sonnet não basta nem para verde', () => {
  assert.equal(decidir(base({ reviews: [aprovIA('claude-sonnet-5-5')] })).resultado, 'aguardando');
});

test('revisão IA sem modelo informado não vale', () => {
  const r = { user: 'claude[bot]', state: 'APPROVED', commit_id: SHA, body: 'ok' };
  assert.equal(decidir(base({ reviews: [r] })).resultado, 'aguardando');
});

test('aprovação de IA feita por outra conta não vale', () => {
  const falsa = { ...aprovIA(), user: CONFIG.bot };
  assert.equal(decidir(base({ reviews: [falsa] })).resultado, 'aguardando');
});

test('revisão IA de commit antigo não vale', () => {
  assert.equal(decidir(base({ reviews: [aprovIA('claude-opus-5-5', 'velho')] })).resultado, 'aguardando');
});

test('teste falhou: devolver', () => {
  const d = decidir(base({ checks: [{ name: 'testes', status: 'completed', conclusion: 'failure' }] }));
  assert.equal(d.resultado, 'devolver');
});

test('testes rodando ou ausentes: aguardando', () => {
  assert.equal(decidir(base({ checks: [{ name: 'testes', status: 'in_progress', conclusion: null }] })).resultado, 'aguardando');
  assert.equal(decidir(base({ checks: [] })).resultado, 'aguardando');
  assert.equal(decidir(base({ checks: [{ name: 'porteiro', status: 'completed', conclusion: 'success' }] })).resultado, 'aguardando');
});

test('IA pediu mudanças no último commit: devolver', () => {
  const r = { user: 'claude[bot]', state: 'CHANGES_REQUESTED', commit_id: SHA, body: 'x\nmodelo: claude-opus-5-5' };
  assert.equal(decidir(base({ reviews: [r] })).resultado, 'devolver');
});

test('3 rodadas sem acordo: espera o Alan', () => {
  const pedido = (sha) => ({ user: 'claude[bot]', state: 'CHANGES_REQUESTED', commit_id: sha, body: 'modelo: claude-opus-5-5' });
  const d = decidir(base({ reviews: [pedido('a'), pedido('b'), pedido('c'), aprovIA()] }));
  assert.equal(d.resultado, 'espera-alan');
});
