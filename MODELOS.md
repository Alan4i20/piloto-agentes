# Qual modelo faz o quê

Preços da API da Anthropic por milhão de tokens (entrada / saída), conferidos em 28/11/2026.

| Nível | Modelo | Preço | Para quê |
|---|---|---|---|
| N0 Rotina | Claude Haiku 5.5 (`claude-haiku-5-5`) | $0,10 / $0,50 | Triagem de issues, rótulos, resumo diário, changelog, formatação, perguntas simples |
| N1 Execução | Claude Sonnet 5.5 (`claude-sonnet-5-5`) | $2 / $10 | Bugs simples, componentes, testes, documentação, refatoração local. **Executor padrão** |
| N2 Complexo | Claude Opus 5.5 (`claude-opus-5-5`) | $4 / $20 | Features em vários arquivos, depuração difícil, planejamento, **revisão de PR padrão** |
| N3 Crítico | Claude Fable 5.2 (`claude-fable-5-2`) | $8 / $40 | Revisão de mudanças vermelhas, segurança, dados, pagamentos, incidentes, auditoria independente |

## Regras de roteamento

1. **Quem revisa nunca fica abaixo de quem escreveu.** PR do Sonnet é revisado pelo Opus. PR vermelho é revisado pelo Fable.
2. **O executor padrão é o Sonnet 5.5.** O orquestrador sobe para o Opus quando a issue toca mais de 3 arquivos, pede desenho de solução ou já falhou uma vez no Sonnet.
3. **Haiku só para tarefas sem decisão de código.** Ele não escreve código que vai para a `main`.
4. **Esforço (effort):** rotina em `low`, execução em `medium`, revisão e planejamento em `high`. Só use `xhigh` ou `max` onde ficar medido que melhora.
5. **Modelos gratuitos ou de terceiros** (como o `solar-mini` atual do Hermes) só para conversa sem consequência. Nunca para orquestrar, revisar ou escrever código.

## Quem usa o quê

| Papel | Modelo |
|---|---|
| Orquestrador (Hermes, dia a dia) | Sonnet 5.5, esforço `medium` |
| Orquestrador planejando algo grande | delega para a rota `profundo` (Opus 5.5) |
| Claude Code executando issue verde ou amarela | Sonnet 5.5 (sobe para Opus 5.5 pelas regras acima) |
| Revisão IA no GitHub Actions | Opus 5.5 · Fable 5.2 para vermelho |
| Resumo diário e triagem | Haiku 5.5 |

## Recalibrar

Depois de 2 semanas de piloto, compare o custo por tarefa concluída (não por chamada) e a taxa de PRs devolvidos por nível. Às vezes um modelo mais forte com esforço menor sai mais barato no fim, porque erra menos e precisa de menos rodadas.
