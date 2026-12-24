# Da consulta à cirurgia, no Painel de CRM

**Pedido (Felipe):** métricas mais interessantes no CRM com os dados que já são coletados.

**Antes:** o painel dependia de campos do CRM quase sempre vazios (ganho/perdido, valor, responsável).
**Depois:** conversão, tempo até a cirurgia e lista de quem não operou, calculados das consultas e cirurgias registradas.

## Regras
- Entra quem teve avaliação ou retorno, não cancelado, até hoje. Período = data da primeira consulta.
- Conversão = operou ou tem cirurgia marcada depois da primeira consulta. Procedimento ambulatorial não conta como cirurgia.
- Quem operou antes da primeira consulta registrada fica de fora.
- Tempo = mediana de dias entre a primeira consulta e a primeira cirurgia seguinte.
- **A conferir:** “Cirurgia realizada” no CRM ou consulta de pré/pós-operatório sem cirurgia cadastrada. Nunca entra em “Consultou e não operou”; enquanto houver, a taxa aparece como “Pelo menos”.
- A lista de contato usa a última consulta e não depende do período. Perdidos no CRM ficam de fora.
- Indicadores do CRM exigem 5 registros preenchidos; antes disso o painel diz o que preencher.

## Mapa de propagação
| Muda | Efeito |
|---|---|
| Consulta ou cirurgia criada, editada, cancelada | recalcula conversão, tempo e listas |
| Etapa ou desfecho no CRM | recalcula “a conferir” e a lista de contato |
| Financeiro, DRE, metas | nenhuma mudança; nada é gravado |

## Fidedignidade
- [x] Só derivação, sem total salvo
- [x] Cada pessoa tem uma única situação (teste)
- [x] Cadastrar a cirurgia corrige lista e taxa (teste)

## Publicação
Sem migração. Testes: `tests/unit/consultationConversion.spec.js`, `tests/e2e/consultation-conversion.spec.js`, `tests/e2e/crm-lead-dashboard.spec.js`.
