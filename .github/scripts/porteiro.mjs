// Porteiro: decide, sem IA, se um PR pode entrar na main.
// Roda sempre a versão da main (pull_request_target / workflow_run). Nunca executa código do PR.
// Uso: node porteiro.mjs avaliar <numero-do-pr>   |   node porteiro.mjs nivel <numero-do-pr>

export const CONFIG = {
  bot: process.env.PORTEIRO_BOT || 'suaempresa-bot', // conta dos agentes
  alan: process.env.PORTEIRO_DONO || 'Alan4i20',
  revisorIA: process.env.PORTEIRO_REVISOR || 'claude[bot]',
  limites: { verde: 400, amarelo: 800 }, // linhas alteradas (adições + remoções)
  maxRodadas: 3,
  sensiveis: [
    '.github/**', 'AGENTS.md', 'CLAUDE.md', '.claude/**', 'CODEOWNERS',
    '**/.env*', '**/migrations/**', '**/migracoes/**',
    'infra/**', 'deploy/**', 'wrangler.toml', '**/*.tf',
  ],
  // check runs que não contam como "testes"
  ignorarChecks: ['porteiro', 'revisao-ia', 'avaliar'],
};

const ORDEM = ['verde', 'amarelo', 'vermelho'];
const MODELO_MINIMO = { verde: 'claude-opus-5-5', amarelo: 'claude-opus-5-5', vermelho: 'claude-fable-5-2' };
const FORCA = { 'claude-haiku-5-5': 0, 'claude-sonnet-5-5': 1, 'claude-opus-5-5': 2, 'claude-fable-5-2': 3 };
const maisAlta = (a, b) => (ORDEM.indexOf(a) >= ORDEM.indexOf(b) ? a : b);

export function globParaRegex(g) {
  let r = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === '*' && g[i + 1] === '*') { r += '.*'; i++; if (g[i + 1] === '/') i++; }
    else if (c === '*') r += '[^/]*';
    else r += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${r}$`);
}
export const ehSensivel = (arquivo, padroes) => padroes.some((p) => globParaRegex(p).test(arquivo));

export function corDoPR({ rotulos, linhas, arquivos }, cfg = CONFIG) {
  const doRotulo = rotulos.map((r) => r.replace('risco:', '')).find((r) => ORDEM.includes(r));
  let cor = doRotulo || 'vermelho'; // sem rótulo de risco: na dúvida, a mais alta
  const motivos = [doRotulo ? `rótulo risco:${doRotulo}` : 'sem rótulo de risco'];
  if (linhas > cfg.limites.amarelo) { cor = 'vermelho'; motivos.push(`${linhas} linhas (> ${cfg.limites.amarelo})`); }
  else if (linhas > cfg.limites.verde) { cor = maisAlta(cor, 'amarelo'); motivos.push(`${linhas} linhas (> ${cfg.limites.verde})`); }
  const sens = arquivos.filter((a) => ehSensivel(a, cfg.sensiveis));
  if (sens.length) { cor = 'vermelho'; motivos.push(`arquivos sensíveis: ${sens.slice(0, 5).join(', ')}`); }
  return { cor, motivos };
}

export const modeloParaCor = (cor) => MODELO_MINIMO[cor];

// Decisão pura. Retorna { resultado, cor, motivos }.
// resultado: 'merge' | 'aguardando' | 'devolver' | 'espera-alan' | 'bloqueado'
export function decidir({ autor, rotulos, linhas, arquivos, headSha, reviews, checks }, cfg = CONFIG) {
  if (![cfg.bot, cfg.alan].includes(autor)) {
    return { resultado: 'bloqueado', cor: 'vermelho', motivos: [`autor ${autor} não é a conta-bot nem o dono`] };
  }
  const { cor, motivos } = corDoPR({ rotulos, linhas, arquivos }, cfg);

  const testes = checks.filter((c) => !cfg.ignorarChecks.includes(c.name));
  if (!testes.length) return { resultado: 'aguardando', cor, motivos: [...motivos, 'nenhum teste rodou ainda'] };
  if (testes.some((c) => c.status !== 'completed')) return { resultado: 'aguardando', cor, motivos: [...motivos, 'testes em andamento'] };
  const falhos = testes.filter((c) => !['success', 'skipped', 'neutral'].includes(c.conclusion));
  if (falhos.length) return { resultado: 'devolver', cor, motivos: [...motivos, `testes falharam: ${falhos.map((c) => c.name).join(', ')}`] };

  const daIA = reviews.filter((r) => r.user === cfg.revisorIA);
  const rodadas = daIA.filter((r) => r.state === 'CHANGES_REQUESTED').length;
  if (rodadas >= cfg.maxRodadas) return { resultado: 'espera-alan', cor, motivos: [...motivos, `${rodadas} rodadas de revisão sem acordo`] };

  const ultimaIA = daIA.filter((r) => r.commit_id === headSha).at(-1);
  if (!ultimaIA) return { resultado: 'aguardando', cor, motivos: [...motivos, 'revisão IA ainda não avaliou o último commit'] };
  if (ultimaIA.state === 'CHANGES_REQUESTED') return { resultado: 'devolver', cor, motivos: [...motivos, 'revisão IA pediu mudanças'] };
  if (ultimaIA.state !== 'APPROVED') return { resultado: 'aguardando', cor, motivos: [...motivos, `revisão IA em estado ${ultimaIA.state}`] };

  const usado = (ultimaIA.body.match(/modelo:\s*([\w.-]+)/i) || [])[1];
  if ((FORCA[usado] ?? -1) < FORCA[MODELO_MINIMO[cor]]) {
    return { resultado: 'aguardando', cor, motivos: [...motivos, `revisão IA usou ${usado || 'modelo não informado'}, mínimo para ${cor} é ${MODELO_MINIMO[cor]}`] };
  }

  if (cor === 'vermelho') {
    const doAlan = reviews.filter((r) => r.user === cfg.alan && r.commit_id === headSha).at(-1);
    if (doAlan?.state !== 'APPROVED') return { resultado: 'espera-alan', cor, motivos: [...motivos, 'vermelho: falta a aprovação do Alan no último commit'] };
  }
  return { resultado: 'merge', cor, motivos };
}

// ---------- E/S com a API do GitHub (só roda no Actions) ----------
async function gh(caminho, opcoes = {}) {
  const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/${caminho}`, {
    ...opcoes,
    headers: { Authorization: `Bearer ${process.env.GITHUB_TOKEN}`, Accept: 'application/vnd.github+json', ...(opcoes.headers || {}) },
  });
  if (!r.ok) throw new Error(`${opcoes.method || 'GET'} ${caminho}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
}
async function todas(caminho) {
  const out = [];
  for (let p = 1; p < 20; p++) {
    const pag = await gh(`${caminho}${caminho.includes('?') ? '&' : '?'}per_page=100&page=${p}`);
    const itens = Array.isArray(pag) ? pag : pag.check_runs;
    out.push(...itens);
    if (itens.length < 100) break;
  }
  return out;
}

async function coletar(numero) {
  const pr = await gh(`pulls/${numero}`);
  const [arquivos, reviews, checks] = await Promise.all([
    todas(`pulls/${numero}/files`),
    todas(`pulls/${numero}/reviews`),
    todas(`commits/${pr.head.sha}/check-runs`),
  ]);
  return {
    pr,
    entrada: {
      autor: pr.user.login,
      rotulos: pr.labels.map((l) => l.name),
      linhas: pr.additions + pr.deletions,
      arquivos: arquivos.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)),
      headSha: pr.head.sha,
      reviews: reviews.map((r) => ({ user: r.user.login, state: r.state, commit_id: r.commit_id, body: r.body || '' })),
      checks: checks.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion })),
    },
  };
}

async function principal() {
  const [modo, numero] = process.argv.slice(2);
  const { pr, entrada } = await coletar(numero);

  if (modo === 'nivel') {
    const { cor } = corDoPR(entrada);
    console.log(`cor=${cor}\nmodelo=${modeloParaCor(cor)}`);
    return;
  }

  const d = decidir(entrada);
  const texto = `[${d.cor}] ${d.resultado}: ${d.motivos.join('; ')}`.slice(0, 140);
  console.log(texto);
  const estado = d.resultado === 'merge' ? 'success' : d.resultado === 'aguardando' ? 'pending' : 'failure';
  await gh(`statuses/${pr.head.sha}`, { method: 'POST', body: JSON.stringify({ state: estado, context: 'porteiro', description: texto }) });

  if (d.resultado === 'espera-alan' || d.resultado === 'bloqueado') {
    await gh(`issues/${numero}/labels`, { method: 'POST', body: JSON.stringify({ labels: ['precisa:alan'] }) });
  }
  if (process.env.GITHUB_OUTPUT) {
    const { appendFileSync } = await import('node:fs');
    appendFileSync(process.env.GITHUB_OUTPUT, `resultado=${d.resultado}\ncor=${d.cor}\n`);
  }
}

import { pathToFileURL } from 'node:url';
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((e) => { console.error(e.message); process.exit(1); });
}
