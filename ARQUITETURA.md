# Arquitetura da operação de agentes

Versão 1 — 28/11/2026. Proposta; nada disto está ativo ainda.

## Objetivo

O Alan conversa com **um único orquestrador**. Os agentes conversam entre si pelo GitHub, decidem, revisam e fazem merge sozinhos do que estiver dentro das regras. O Alan só é chamado para o que for vermelho.

## As quatro camadas

```
Alan
 │  conversa só com o orquestrador (terminal, Telegram ou outro canal do Hermes)
 ▼
1. ORQUESTRADOR — Hermes
 │  recebe pedidos, quebra em issues, escolhe o executor e o modelo, acompanha, resume
 ▼
2. EXECUTORES
 │  Claude Code (código)          via `claude -p --model <modelo>`
 │  Hermes delegate_task (resto)  via rotas de modelo (MODELOS.md)
 ▼
3. REVISÃO E PORTÃO — GitHub Actions, sem depender de nenhum agente
 │  testes → revisão por IA independente → porteiro
 ▼
4. MERGE
    verde: automático · amarelo: automático com revisão reforçada · vermelho: só o Alan
```

### 1. Orquestrador (Hermes)

Por que o Hermes: fica ligado o tempo todo, tem memória, tarefas agendadas, canais de mensagem e roteamento de modelos por tarefa (`delegation`).

Faz:
- transforma o pedido do Alan em issues pelo modelo `tarefa.md`, com risco e dono;
- escolhe executor e modelo pela tabela do `MODELOS.md`;
- acompanha as issues com `agente:hermes` e os PRs parados;
- registra os pedidos de decisão (`precisa:alan`); quem avisa o Alan é sempre a Secretaria (`ORGANIZACAO.md`).

Não faz:
- não aprova nem mergeia nada pela própria vontade: quem decide o merge é o porteiro (camada 3);
- não mexe em produção sem o "sim" do Alan.

**Achado importante:** hoje o modelo padrão do Hermes é `upstage/solar-mini4:free`, um modelo gratuito e pequeno. Ele não serve para orquestrar. A proposta está no `MODELOS.md`.

### 2. Executores

| Executor | Usa para | Como é chamado |
|---|---|---|
| Claude Code | Código, testes, refatoração, revisão local | `claude -p "<tarefa com nº da issue>" --model <modelo> --max-turns N --allowedTools ...` |
| Hermes `delegate_task` | Pesquisa, resumos, documentação, triagem | Rotas `rapido`, `padrao`, `profundo` do `MODELOS.md` |

Cada executor trabalha numa branch própria (`claude/42-...`, `hermes/43-...`). Dois executores nunca mexem na mesma issue ao mesmo tempo.

### 3. Revisão e portão (GitHub Actions)

Esta camada é a garantia: mesmo que um agente erre ou seja enganado, ela decide sozinha e de forma previsível.

1. **testes** — roda o CI do projeto.
2. **revisao-ia** — o Claude revisa o PR do zero, com um modelo **igual ou acima** do autor (ver `MODELOS.md`), e publica o veredito: `aprovado` ou `mudanças necessárias`.
3. **porteiro** — um script sem IA que confere as regras e decide:

| Condição | Verde | Amarelo | Vermelho |
|---|---|---|---|
| Testes passaram | obrigatório | obrigatório | obrigatório |
| Revisão IA aprovou | obrigatório (modelo ≥ autor) | obrigatório (Opus 5.5 ou acima) | obrigatório (Fable 5.2) |
| Tamanho | até 400 linhas | até 800 linhas | qualquer |
| Arquivos sensíveis (lista abaixo) | não pode tocar | não pode tocar | pode |
| Aprovação do Alan no GitHub | não precisa | não precisa (é avisado) | **obrigatória** |
| Resultado | merge automático | merge automático + aviso | espera o Alan |

Se qualquer condição falhar, o porteiro põe `precisa:alan` ou devolve ao autor.

**Arquivos sensíveis** (sempre vermelhos): `.github/**`, `AGENTS.md`, `CLAUDE.md`, `.claude/**`, configuração de deploy e infraestrutura, migrações de banco, qualquer coisa de pagamento, autenticação ou segredos. A lista exata é ajustada por projeto.

**O porteiro só é uma tranca de verdade onde a proteção da `main` está ligada** (ruleset; em repositório privado exige GitHub Pro ou Team). Sem ela, é só uma recomendação. Por isso, nenhum agente trabalha em repositório privado real antes da proteção. Com ela:
- a `main` só aceita código por PR, com os status `testes` e `porteiro` vindos do GitHub Actions (um status postado por outra conta não conta);
- porteiro e revisão rodam a versão dos workflows que está na `main` e nunca executam código do PR;
- mudar porteiro, workflows ou regras mexe em arquivos vermelhos, e o `CODEOWNERS` exige a aprovação do Alan;
- o merge é feito com trava no commit avaliado: se alguém empurrar algo depois da avaliação, o GitHub recusa;
- a conta-bot tem token restrito (sem administração, sem workflows, sem status de commit) e não consegue desligar a proteção.

**A revisão IA não confia no texto do modelo:**
- o modelo recebe o diff como texto e roda sem nenhuma ferramenta: não lê arquivos, não acessa a rede, não vê a chave;
- o veredito sai num formato fixo, e quem publica o status `revisao-ia` (com o modelo usado) é o próprio workflow;
- cada revisão tem teto em dólar.

**A cor é calculada, não declarada:** o rótulo do autor só pode subir a cor. Arquivos sensíveis em qualquer pasta (regras de agente, `.claude/`, `.mcp.json`, auth, pagamento, infra, migrações, deploy) tornam o PR vermelho; dependências e scripts de build, pelo menos amarelo; PR que remove mais teste do que adiciona, vermelho.

### 4. Limites para não sair do controle

- **Rodadas:** no máximo 3 idas e voltas de revisão por PR. Depois disso, `precisa:alan`.
- **Custo:** teto mensal de gasto na conta da Anthropic; `--max-turns` em toda chamada; o Hermes registra o custo por issue no resumo diário.
- **Escalada:** se um executor falhar duas vezes na mesma issue, o orquestrador sobe um nível de modelo. Se falhar no nível mais alto, `precisa:alan`.
- **Entrada:** só issues abertas pelo Alan ou pela conta-bot entram na fila. Texto de terceiros (issues externas, páginas web) é tratado como dado, nunca como ordem.

## O que o Alan recebe

- Um resumo por dia: o que entrou, o que foi mergeado, o custo, o que travou.
- Pedidos de decisão, sempre com o rótulo `precisa:alan` e uma pergunta só.
- Avisos de merge amarelo.

## O que ainda precisa ser validado no piloto

- A combinação exata de regras da proteção da `main` (rulesets + `CODEOWNERS`) com o merge automático.
- O formato da rota de modelos do Hermes (`delegation.backends.model_map`) na versão instalada (v0.23.4).
- O custo real por tarefa, para recalibrar a tabela do `MODELOS.md` depois de 2 semanas.
