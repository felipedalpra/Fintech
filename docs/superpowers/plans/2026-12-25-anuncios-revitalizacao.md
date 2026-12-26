# Anúncios: página refeita e análise unificada na Íris

**Pedido:** página de Meta Ads mais intuitiva, na marca, com dados mais úteis para a clínica e a análise por IA dentro da Íris.

## Antes e depois
- Antes: dez indicadores pequenos, quatro gráficos, zeros quando não havia conexão, resultado = só formulário, IA em aba separada.
- Depois: contatos (conversas iniciadas + cadastros) como resultado; investimento, custo por contato e comparação; gráfico único; lista campanha → conjunto → anúncio; público; galeria; perguntas prontas que abrem a Íris.

## Regras
- Contato = `messaging_conversation_started_7d` + `leads`. Custo por contato = investimento ÷ contatos; sem contato, “—”.
- Linha antiga sem `actions` tem conversas desconhecidas: a tela avisa e nenhum alerta de “sem contato” é feito.
- Totais vêm sempre do nível campanha da conta inteira; busca e abertura mudam só a lista.
- Público é consulta direta à Meta, sem gravação; recusa da Meta afeta só aquele bloco.
- CRM: só oportunidade com `meta_lead_id`; consulta e cirurgia a partir do dia do cadastro, sem canceladas. Conversa de WhatsApp não traz o anúncio de origem e isso é dito na tela.
- Investimento em anúncio não entra no financeiro.

## Mapa de propagação
| Muda | Afeta | Não afeta |
|---|---|---|
| Definição de resultado | Página, galeria, leituras, Íris (`adsResults.js`, fonte única) | DRE, fluxo, metas, painel de CRM |
| Aba Análises removida | `mode: meta-analysis` sai da API; `meta_analyses` permanece e segue na exportação | Sincronização |
| Evento `surgimetrics:open-copilot` com `detail.question` | Conversa nova na Íris | Apresentação guiada (sem pergunta) |

## Fidedignidade
- [x] Soma das campanhas = soma da série diária = total (teste unitário)
- [x] Íris e tela usam as mesmas funções
- [x] Ausência nunca vira zero; comparação só com base anterior
- [x] Consultas paginadas (limite de 1.000 linhas)
- [x] Acesso: administração e gestão, como antes; público validado no servidor

## Testes e riscos
Unitários `adsResults`, `metaComparison`, `metaActions`; e2e `meta-ads`, `meta-creatives`, `meta-connection`. Sem migração. O recorte de público só pode ser confirmado com uma conta real após a publicação.
