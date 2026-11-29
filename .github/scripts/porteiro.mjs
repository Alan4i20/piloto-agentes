// Porteiro: decide, sem IA, se um PR pode entrar na main.
// Roda sempre a versão da main (pull_request_target, workflow_run, schedule). Nunca executa código do PR.
// Uso:
//   node porteiro.mjs avaliar <pr>     avalia um PR e faz o merge se tudo estiver certo
//   node porteiro.mjs avaliar-todos    avalia todos os PRs abertos
//   node porteiro.mjs nivel <pr>       imprime cor e modelo mínimo de revisão (para o revisao-ia.yml)
import { pathToFileURL } from 'node:url';
import { appendFileSync } from 'node:fs';

const lista = (s) => (s || '').split(',').map((x) => x.trim()).filter(Boolean);

export const CONFIG = {
  bot: process.env.PORTEIRO_BOT || null, // conta dos agentes (variável do repositório)
  alan: process.env.PORTEIRO_DONO || 'Alan4i20',
  // PRs de atualização do Dependabot são aceitos, mas sempre vermelhos (risco de dependência adulterada).
  dependabot: 'dependabot[bot]',
  // A revisão IA é registrada pelo próprio workflow (status "revisao-ia"), nunca por texto do modelo.
  origemConfiavel: 'github-actions[bot]',
  limites: { verde: 400, amarelo: 800 }, // linhas alteradas (adições + remoções)
  maxRodadas: 3,
  // Vermelho: só entra com aprovação do Alan.
  sensiveis: [
    '.github/**', 'CODEOWNERS',
    '**/AGENTS.md', '**/AGENTS.override.md', '**/CLAUDE.md', '**/.hermes.md', '**/HERMES.md',
    '**/.claude/**', '**/.mcp.json', '**/.cursorrules', '**/.cursor/**',
    '**/.env*', '**/.npmrc', '**/Dockerfile', '**/docker-compose*.yml',
    '**/migrations/**', '**/migracoes/**', '**/infra/**', '**/deploy/**', '**/*.tf',
    '**/wrangler.toml', '**/vercel.json', '**/netlify.toml',
    '**/auth/**', '**/autenticacao/**', '**/payment*/**', '**/pagamento*/**', '**/checkout/**',
    ...lista(process.env.PORTEIRO_SENSIVEIS_EXTRA), // por projeto
  ],
  // Pelo menos amarelo: dependências e scripts de build.
  atencao: [
    '**/package.json', '**/package-lock.json', '**/pnpm-lock.yaml', '**/yarn.lock',
    '**/requirements*.txt', '**/pyproject.toml', '**/poetry.lock', '**/Pipfile*',
    '**/go.mod', '**/go.sum', '**/Cargo.toml', '**/Cargo.lock', '**/Gemfile*', '**/composer.*',
    '**/Makefile', 'scripts/**',
  ],
  ehTeste: /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(go|py)$|(^|\/)test_[^/]+\.py$/,
  ehDoc: /\.(md|txt)$|^docs\//,
  ignorarChecks: ['porteiro', 'revisao-ia', 'revisar', 'avaliar'],
  // Verificações que precisam existir e passar em todo PR (variável PORTEIRO_CHECKS, por projeto).
  checksObrigatorios: lista(process.env.PORTEIRO_CHECKS).length ? lista(process.env.PORTEIRO_CHECKS) : ['testes'],
  // PR vermelho também precisa da revisão só de segurança (status "seguranca-ia").
  exigirSeguranca: process.env.PORTEIRO_SEM_SEGURANCA !== '1',
};

const ORDEM = ['verde', 'amarelo', 'vermelho'];
const FORCA = { 'claude-haiku-5-5': 0, 'claude-sonnet-5-5': 1, 'claude-opus-5-5': 2, 'claude-fable-5-2': 3 };
const subir = (a, b) => (ORDEM.indexOf(a) >= ORDEM.indexOf(b) ? a : b);

export function globParaRegex(g) {
  let r = '';
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (g.startsWith('**/', i)) { r += '(?:.*/)?'; i += 2; }
    else if (g.startsWith('**', i)) { r += '.*'; i += 1; }
    else if (c === '*') r += '[^/]*';
    else r += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${r}$`);
}
export const casa = (arquivo, padroes) => padroes.some((p) => globParaRegex(p).test(arquivo));
export const ehSensivel = (arquivo, cfg = CONFIG) => casa(arquivo, cfg.sensiveis);

// arquivos: [{ nome, adicionadas, removidas }]
export function corDoPR({ rotulos, arquivos, autor }, cfg = CONFIG) {
  const nomes = arquivos.map((a) => a.nome);
  const linhas = arquivos.reduce((s, a) => s + a.adicionadas + a.removidas, 0);
  const doRotulo = rotulos.map((r) => r.replace('risco:', '')).find((r) => ORDEM.includes(r));
  // O rótulo só pode SUBIR a cor; sem rótulo, na dúvida, vermelho.
  let cor = doRotulo || 'vermelho';
  const motivos = [doRotulo ? `rótulo risco:${doRotulo}` : 'sem rótulo de risco'];

  if (linhas > cfg.limites.amarelo) { cor = 'vermelho'; motivos.push(`${linhas} linhas (> ${cfg.limites.amarelo})`); }
  else if (linhas > cfg.limites.verde) { cor = subir(cor, 'amarelo'); motivos.push(`${linhas} linhas (> ${cfg.limites.verde})`); }

  const atencao = nomes.filter((n) => casa(n, cfg.atencao));
  if (atencao.length) { cor = subir(cor, 'amarelo'); motivos.push(`dependências ou build: ${atencao.slice(0, 3).join(', ')}`); }

  const sens = nomes.filter((n) => casa(n, cfg.sensiveis));
  if (sens.length) { cor = 'vermelho'; motivos.push(`arquivos sensíveis: ${sens.slice(0, 5).join(', ')}`); }

  if (autor && autor === cfg.dependabot) { cor = 'vermelho'; motivos.push('atualização do Dependabot: sempre com aprovação do Alan'); }

  const testes = arquivos.filter((a) => cfg.ehTeste.test(a.nome));
  const tAdd = testes.reduce((s, a) => s + a.adicionadas, 0);
  const tRem = testes.reduce((s, a) => s + a.removidas, 0);
  if (tRem > tAdd) { cor = 'vermelho'; motivos.push(`remove mais linhas de teste (${tRem}) do que adiciona (${tAdd})`); }

  const soDocs = nomes.length > 0 && nomes.every((n) => cfg.ehDoc.test(n)) && !sens.length;
  return { cor, motivos, soDocs, linhas };
}

export function modeloMinimo(cor, soDocs) {
  if (cor === 'vermelho') return 'claude-fable-5-2';
  if (cor === 'verde' && soDocs) return 'claude-sonnet-5-5';
  return 'claude-opus-5-5';
}

// Lê o status "revisao-ia" escrito pelo workflow: "aprovado · modelo=claude-opus-5-5"
export function lerRevisao(status, cfg = CONFIG) {
  if (!status) return { ok: false, motivo: 'revisão IA ainda não avaliou o último commit' };
  if (status.creator !== cfg.origemConfiavel) return { ok: false, motivo: `status revisao-ia de origem não confiável (${status.creator})` };
  if (status.state === 'pending') return { ok: false, motivo: 'revisão IA em andamento' };
  const m = (status.description || '').match(/^(aprovado|mudancas|erro) · modelo=([\w.-]+)/);
  if (!m) return { ok: false, motivo: 'status revisao-ia em formato inesperado' };
  return { ok: true, veredito: m[1], modelo: m[2], state: status.state };
}

// Decisão pura. Retorna { resultado, cor, motivos }.
// resultado: 'merge' | 'aguardando' | 'devolver' | 'espera-alan' | 'bloqueado'
export function decidir({ autor, deFork, rotulos, arquivos, revisao, revisaoSeguranca, rodadas, aprovacaoAlan, checks }, cfg = CONFIG) {
  if (deFork) return { resultado: 'bloqueado', cor: 'vermelho', motivos: ['PR de fork'], fork: true };
  const permitidos = [cfg.bot, cfg.alan, cfg.dependabot].filter(Boolean);
  if (!permitidos.includes(autor)) {
    return { resultado: 'bloqueado', cor: 'vermelho', motivos: [`autor ${autor} não é a conta-bot nem o dono`] };
  }
  const { cor, motivos, soDocs } = corDoPR({ rotulos, arquivos, autor }, cfg);
  const com = (resultado, motivo) => ({ resultado, cor, motivos: [...motivos, motivo] });

  // Testes: pelo menos um sucesso explícito e nenhuma falha.
  const testes = checks.filter((c) => !cfg.ignorarChecks.includes(c.name));
  if (testes.some((c) => c.status !== 'completed')) return com('aguardando', 'testes em andamento');
  const falhos = testes.filter((c) => !['success', 'skipped', 'neutral'].includes(c.conclusion));
  if (falhos.length) return com('devolver', `testes falharam: ${falhos.map((c) => c.name).join(', ')}`);
  if (!testes.some((c) => c.conclusion === 'success')) return com('aguardando', 'nenhum teste passou ainda');
  const faltando = cfg.checksObrigatorios.filter((n) => !testes.some((c) => c.name === n && c.conclusion === 'success'));
  if (faltando.length) return com('aguardando', `falta passar: ${faltando.join(', ')}`);

  if (rodadas >= cfg.maxRodadas) return com('espera-alan', `${rodadas} rodadas de revisão sem acordo`);

  const r = lerRevisao(revisao, cfg);
  if (!r.ok) return com('aguardando', r.motivo);
  if (r.veredito === 'erro') return com('espera-alan', 'a revisão IA não conseguiu rodar');
  if (r.veredito === 'mudancas') return com('devolver', 'revisão IA pediu mudanças');
  const minimo = modeloMinimo(cor, soDocs);
  if ((FORCA[r.modelo] ?? -1) < FORCA[minimo]) return com('aguardando', `revisão feita com ${r.modelo}; o mínimo para ${cor} é ${minimo}`);

  if (cor === 'vermelho' && cfg.exigirSeguranca) {
    const s = lerRevisao(revisaoSeguranca, cfg);
    if (!s.ok) return com('aguardando', `segurança: ${s.motivo}`);
    if (s.veredito === 'erro') return com('espera-alan', 'a revisão de segurança não conseguiu rodar');
    if (s.veredito === 'mudancas') return com('devolver', 'a revisão de segurança pediu mudanças');
    if ((FORCA[s.modelo] ?? -1) < FORCA['claude-opus-5-5']) return com('aguardando', `revisão de segurança feita com ${s.modelo}`);
  }
  if (cor === 'vermelho' && !aprovacaoAlan) return com('espera-alan', 'vermelho: falta a aprovação do Alan no último commit');
  return { resultado: 'merge', cor, motivos };
}

// Issues citadas com "Closes/Fixes/Resolves #N" (ou "Fecha/Resolve #N") na descrição do PR.
export function issuesLigadas(texto) {
  return [...new Set([...(texto || '').matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|fecha)\s+#(\d+)/gi)].map((m) => Number(m[1])))];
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
async function todas(caminho, chave) {
  const out = [];
  for (let p = 1; p <= 20; p++) {
    const pag = await gh(`${caminho}${caminho.includes('?') ? '&' : '?'}per_page=100&page=${p}`);
    const itens = chave ? pag[chave] : pag;
    out.push(...itens);
    if (itens.length < 100) break;
  }
  return out;
}

async function coletar(numero) {
  const pr = await gh(`pulls/${numero}`);
  const sha = pr.head.sha;
  const [arquivos, reviews, checks, statuses, comentarios] = await Promise.all([
    todas(`pulls/${numero}/files`),
    todas(`pulls/${numero}/reviews`),
    todas(`commits/${sha}/check-runs`, 'check_runs'),
    todas(`commits/${sha}/statuses`),
    todas(`issues/${numero}/comments`),
  ]);
  const rev = statuses.find((s) => s.context === 'revisao-ia'); // a API devolve o mais recente primeiro
  const seg = statuses.find((s) => s.context === 'seguranca-ia');
  const doAlan = reviews.filter((r) => r.user.login === CONFIG.alan && r.commit_id === sha).at(-1);
  return {
    pr,
    entrada: {
      autor: pr.user.login,
      deFork: pr.head.repo?.full_name !== pr.base.repo.full_name,
      rotulos: pr.labels.map((l) => l.name),
      arquivos: arquivos.flatMap((f) => {
        const base = { adicionadas: f.additions, removidas: f.deletions };
        return [{ nome: f.filename, ...base }, ...(f.previous_filename ? [{ nome: f.previous_filename, adicionadas: 0, removidas: 0 }] : [])];
      }),
      revisao: rev && { state: rev.state, description: rev.description, creator: rev.creator?.login },
      revisaoSeguranca: seg && { state: seg.state, description: seg.description, creator: seg.creator?.login },
      rodadas: comentarios.filter((c) => c.user.login === CONFIG.origemConfiavel && c.body.includes('<!-- revisao-ia:mudancas -->')).length,
      aprovacaoAlan: doAlan?.state === 'APPROVED',
      checks: checks.map((c) => ({ name: c.name, status: c.status, conclusion: c.conclusion })),
    },
  };
}

async function avaliar(numero) {
  const { pr, entrada } = await coletar(numero);
  const d = decidir(entrada);
  const texto = `[${d.cor}] ${d.resultado}: ${d.motivos.join('; ')}`.slice(0, 140);
  console.log(`#${numero} ${texto}`);
  const estado = d.resultado === 'merge' ? 'success' : d.resultado === 'aguardando' ? 'pending' : 'failure';
  await gh(`statuses/${pr.head.sha}`, { method: 'POST', body: JSON.stringify({ state: estado, context: 'porteiro', description: texto }) });

  if (d.resultado === 'espera-alan' || (d.resultado === 'bloqueado' && !d.fork)) {
    if (!entrada.rotulos.includes('precisa:alan')) {
      await gh(`issues/${numero}/labels`, { method: 'POST', body: JSON.stringify({ labels: ['precisa:alan'] }) });
    }
  }
  if (d.resultado === 'merge') {
    // sha = trava: se alguém empurrar um commit novo depois da avaliação, o GitHub recusa o merge.
    await gh(`pulls/${numero}/merge`, { method: 'PUT', body: JSON.stringify({ sha: pr.head.sha, merge_method: 'squash' }) });
    console.log(`#${numero} mergeado`);
    // O GitHub não fecha a issue do "Closes #N" quando o merge é feito pelo token do Actions; o porteiro fecha.
    for (const n of issuesLigadas(pr.body)) {
      try {
        await gh(`issues/${n}/comments`, { method: 'POST', body: JSON.stringify({ body: `Entregue no PR #${numero}, mergeado pelo porteiro.` }) });
        await gh(`issues/${n}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
        await gh(`issues/${n}/labels/${encodeURIComponent('status:em-andamento')}`, { method: 'DELETE' }).catch(() => {});
        console.log(`#${numero} fechou a issue #${n}`);
      } catch (e) { console.error(`#${numero}: não consegui fechar a issue #${n}: ${e.message}`); }
    }
  }
  return d;
}

async function principal() {
  const [modo, numero] = process.argv.slice(2);
  if (modo === 'nivel') {
    const { entrada } = await coletar(numero);
    const { cor, soDocs } = corDoPR(entrada);
    const saida = `cor=${cor}\nmodelo=${modeloMinimo(cor, soDocs)}\n`;
    process.stdout.write(saida);
    return;
  }
  if (modo === 'avaliar') {
    const d = await avaliar(numero);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `resultado=${d.resultado}\ncor=${d.cor}\n`);
    return;
  }
  if (modo === 'avaliar-todos') {
    const abertos = await todas('pulls?state=open');
    for (const p of abertos.filter((x) => !x.draft)) {
      try { await avaliar(p.number); } catch (e) { console.error(`#${p.number}: ${e.message}`); }
    }
    return;
  }
  throw new Error(`modo desconhecido: ${modo}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  principal().catch((e) => { console.error(e.message); process.exit(1); });
}
