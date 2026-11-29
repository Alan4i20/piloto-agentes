// Rode com: node --test ".github/scripts/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidir, corDoPR, ehSensivel, lerRevisao, issuesLigadas, CONFIG } from './porteiro.mjs';

const cfg = { ...CONFIG, bot: 'empresa-bot' };
const arq = (nome, adicionadas = 10, removidas = 0) => ({ nome, adicionadas, removidas });
const ok = [{ name: 'testes', status: 'completed', conclusion: 'success' }];
const rev = (veredito = 'aprovado', modelo = 'claude-opus-5-5', extra = {}) => ({
  state: veredito === 'aprovado' ? 'success' : 'failure',
  description: `${veredito} · modelo=${modelo}`,
  creator: 'github-actions[bot]',
  ...extra,
});
const base = (extra = {}) => ({
  autor: 'empresa-bot', deFork: false, rotulos: ['risco:verde'], arquivos: [arq('src/app.js', 100, 20)],
  revisao: rev(), rodadas: 0, aprovacaoAlan: false, checks: ok, ...extra,
});
const decide = (x) => decidir(x, cfg);
const cor = (arquivos, rotulos = ['risco:verde']) => corDoPR({ rotulos, arquivos }, cfg).cor;

test('verde com testes e revisão aprovada: merge', () => {
  assert.equal(decide(base()).resultado, 'merge');
});

test('autor desconhecido e fork: bloqueado', () => {
  assert.equal(decide(base({ autor: 'estranho' })).resultado, 'bloqueado');
  const f = decide(base({ deFork: true }));
  assert.equal(f.resultado, 'bloqueado');
  assert.equal(f.fork, true);
});

test('sem conta-bot configurada, só o dono é aceito', () => {
  assert.equal(decidir(base(), { ...CONFIG, bot: null }).resultado, 'bloqueado');
  assert.equal(decidir(base({ autor: 'Alan4i20' }), { ...CONFIG, bot: null }).resultado, 'merge');
});

test('sem rótulo de risco vira vermelho e espera o Alan', () => {
  const d = decide(base({ rotulos: [], revisao: rev('aprovado', 'claude-fable-5-2'), revisaoSeguranca: rev() }));
  assert.equal(d.cor, 'vermelho');
  assert.equal(d.resultado, 'espera-alan');
});

test('tamanho sobe a cor', () => {
  assert.equal(cor([arq('src/a.js', 450)]), 'amarelo');
  assert.equal(cor([arq('src/a.js', 900)]), 'vermelho');
});

test('rótulo não consegue baixar a cor', () => {
  assert.equal(cor([arq('.github/workflows/ci.yml')], ['risco:verde']), 'vermelho');
  assert.equal(cor([arq('src/a.js')], ['risco:vermelho']), 'vermelho');
});

test('arquivos sensíveis em qualquer pasta viram vermelho', () => {
  for (const a of [
    '.github/workflows/ci.yml', '.github/scripts/porteiro.mjs', 'AGENTS.md', 'pacotes/web/CLAUDE.md',
    'app/.claude/settings.json', '.mcp.json', 'db/migrations/001.sql', 'web/.env.local',
    'src/auth/login.js', 'src/pagamentos/pix.js', 'servicos/infra/rede.tf', 'Dockerfile', 'wrangler.toml',
  ]) assert.equal(cor([arq(a)]), 'vermelho', a);
});

test('dependências e build viram pelo menos amarelo', () => {
  for (const a of ['package.json', 'web/package-lock.json', 'requirements.txt', 'scripts/build.sh']) {
    assert.equal(cor([arq(a)]), 'amarelo', a);
  }
});

test('arquivos comuns não são sensíveis', () => {
  for (const a of ['src/components/Header.jsx', 'docs/AGENTS-notas.md', 'src/autor.js', 'meuAGENTS.md']) {
    assert.equal(ehSensivel(a, cfg), false, a);
  }
});

test('PR que remove mais teste do que adiciona vira vermelho', () => {
  assert.equal(cor([arq('src/a.js', 5), arq('test/a.test.js', 1, 30)]), 'vermelho');
  assert.equal(cor([arq('src/a.js', 5), arq('test/a.test.js', 30, 1)]), 'verde');
});

test('revisão só vale se o status veio do próprio workflow', () => {
  assert.equal(lerRevisao(rev('aprovado', 'claude-opus-5-5', { creator: 'empresa-bot' }), cfg).ok, false);
  assert.equal(decide(base({ revisao: rev('aprovado', 'claude-opus-5-5', { creator: 'empresa-bot' }) })).resultado, 'aguardando');
});

test('revisão em formato inesperado não vale', () => {
  assert.equal(decide(base({ revisao: { state: 'success', description: 'ok', creator: 'github-actions[bot]' } })).resultado, 'aguardando');
});

test('modelo mínimo por cor', () => {
  assert.equal(decide(base({ revisao: rev('aprovado', 'claude-sonnet-5-5') })).resultado, 'aguardando');
  const docs = base({ arquivos: [arq('docs/guia.md')], revisao: rev('aprovado', 'claude-sonnet-5-5') });
  assert.equal(decide(docs).resultado, 'merge');
  const verm = base({ rotulos: ['risco:vermelho'], revisao: rev('aprovado', 'claude-opus-5-5'), revisaoSeguranca: rev(), aprovacaoAlan: true });
  assert.equal(decide(verm).resultado, 'aguardando');
});

test('vermelho com revisão Fable, revisão de segurança e aprovação do Alan: merge', () => {
  const d = decide(base({ rotulos: ['risco:vermelho'], revisao: rev('aprovado', 'claude-fable-5-2'), revisaoSeguranca: rev(), aprovacaoAlan: true }));
  assert.equal(d.resultado, 'merge');
});

test('vermelho sem revisão de segurança aguarda; segurança pedindo mudanças devolve', () => {
  const v = { rotulos: ['risco:vermelho'], revisao: rev('aprovado', 'claude-fable-5-2'), aprovacaoAlan: true };
  assert.equal(decide(base(v)).resultado, 'aguardando');
  assert.equal(decide(base({ ...v, revisaoSeguranca: rev('mudancas') })).resultado, 'devolver');
  assert.equal(decide(base({ ...v, revisaoSeguranca: rev('aprovado', 'claude-opus-5-5', { creator: 'empresa-bot' }) })).resultado, 'aguardando');
});

test('verificações obrigatórias do projeto precisam passar', () => {
  const c2 = { ...cfg, checksObrigatorios: ['testes', 'cobertura', 'segredos'] };
  assert.equal(decidir(base(), c2).resultado, 'aguardando');
  const todos = ['testes', 'cobertura', 'segredos'].map((name) => ({ name, status: 'completed', conclusion: 'success' }));
  assert.equal(decidir(base({ checks: todos }), c2).resultado, 'merge');
  const falha = [...todos.slice(0, 2), { name: 'segredos', status: 'completed', conclusion: 'failure' }];
  assert.equal(decidir(base({ checks: falha }), c2).resultado, 'devolver');
});

test('vermelho sem aprovação do Alan: espera o Alan', () => {
  const d = decide(base({ rotulos: ['risco:vermelho'], revisao: rev('aprovado', 'claude-fable-5-2'), revisaoSeguranca: rev() }));
  assert.equal(d.resultado, 'espera-alan');
});

test('testes: falha devolve; rodando, ausentes ou só pulados aguardam', () => {
  assert.equal(decide(base({ checks: [{ name: 'testes', status: 'completed', conclusion: 'failure' }] })).resultado, 'devolver');
  assert.equal(decide(base({ checks: [{ name: 'testes', status: 'in_progress', conclusion: null }] })).resultado, 'aguardando');
  assert.equal(decide(base({ checks: [] })).resultado, 'aguardando');
  assert.equal(decide(base({ checks: [{ name: 'testes', status: 'completed', conclusion: 'skipped' }] })).resultado, 'aguardando');
  assert.equal(decide(base({ checks: [{ name: 'porteiro', status: 'completed', conclusion: 'success' }] })).resultado, 'aguardando');
});

test('revisão pediu mudanças: devolver; revisão com erro: espera o Alan', () => {
  assert.equal(decide(base({ revisao: rev('mudancas') })).resultado, 'devolver');
  assert.equal(decide(base({ revisao: rev('erro') })).resultado, 'espera-alan');
});

test('3 rodadas sem acordo: espera o Alan', () => {
  assert.equal(decide(base({ rodadas: 3 })).resultado, 'espera-alan');
});

test('Dependabot: aceito, sempre vermelho, entra só com a aprovação do Alan', () => {
  const dep = { autor: 'dependabot[bot]', rotulos: ['risco:amarelo'], arquivos: [arq('package-lock.json', 30, 30)],
    revisao: rev('aprovado', 'claude-fable-5-2'), revisaoSeguranca: rev() };
  const espera = decide(base(dep));
  assert.equal(espera.cor, 'vermelho');
  assert.equal(espera.resultado, 'espera-alan');
  assert.equal(decide(base({ ...dep, aprovacaoAlan: true })).resultado, 'merge');
  assert.equal(corDoPR({ rotulos: ['risco:verde'], arquivos: [arq('package.json')], autor: 'dependabot[bot]' }, cfg).cor, 'vermelho');
});

test('Dependabot: revisão IA abaixo do mínimo de vermelho não serve', () => {
  const d = decide(base({ autor: 'dependabot[bot]', revisao: rev('aprovado', 'claude-opus-5-5'), revisaoSeguranca: rev(), aprovacaoAlan: true }));
  assert.equal(d.resultado, 'aguardando');
});

test('issues ligadas ao PR: Closes, Fixes, Resolves e Fecha, sem repetir', () => {
  assert.deepEqual(issuesLigadas('Closes #21\nfixes #3 e Resolve #21. Fecha #7. Refs #9'), [21, 3, 7]);
  assert.deepEqual(issuesLigadas(null), []);
});
