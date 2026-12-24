# Abater do que falta pagar uma entrada do extrato

Data: 2026-12-23 · Status: implementada em `feat/abater-extrato-cirurgia`

## 1. Goal
A ficha mostra quanto cada cirurgia vale, quanto foi pago e quanto falta, e a gestão liga o pagamento do extrato à cirurgia sem relançar.

## 2. Contexto do cliente
O extrato traz o dinheiro, mas não a cirurgia. A dívida não caía e o faturamento contava a cirurgia e o PIX. Pedido do Felipe em 23/12.

## 3. Área e navegação
Relacionamento → Pacientes → ficha, abas Resumo e Financeiro.

## 4. Benchmark
Olist/Tiny: baixa de conta a receber a partir do lançamento bancário.

## 5. Fluxo ideal
1. A equipe registra a cirurgia (a ficha avisa quando há pagamentos sem cirurgia).
2. Na entrada, a gestão escolhe “Abater de uma cirurgia”, vê quanto vai faltar e confirma.
3. Pode desfazer. Prótese e malha cobradas à parte não devem ser abatidas.

## 6. Modelo de dados e propagação
O pagamento vira parcela recebida no cronograma da cirurgia (`payment_method` + `receipt_settlements`, com `revenueId`). A entrada recebe `receipt_match` com `createdReceipt`.

| Muda | Não muda |
|---|---|
| Falta pagar, contas a receber, DRE e metas (deixam de contar em dobro), relatórios, assistente | Valor total da cirurgia, valor e data da entrada, total de caixa |

## 7. Integrações
Nenhuma.

## 8. Permissões
Abater e desfazer: admin e gestão. Ver valores: quem já vê a ficha.

## 9. Mapa de arquivos
`src/lib/surgeryRevenueSettlement.js`, `src/lib/revenueReceiptMatch.js`, `src/components/RevenueSurgerySettlement.jsx`, `src/components/RevenueReceiptReview.jsx`, `src/components/Patients.jsx`, `src/components/Sales.jsx`, `src/components/FinancialImport.jsx`, `supabase/extra_revenue_surgery_settlement.sql`.

## 10. Tasks
- [x] Valores na ficha, aviso sem cirurgia, abater e desfazer.
- [ ] Publicar: migração primeiro, app depois.
- [ ] Separar honorário, prótese e malha: aguarda o Jonas.

## 11. Checklist de fidedignidade
- Não abate mais do que falta.
- Entrada abatida não pode ser removida do financeiro sem desfazer (banco).
- Cirurgia com conciliação ou cobrança ativa é recusada (banco).
- A entrada é gravada antes da cirurgia: se o banco recusar, a cirurgia não é tocada.
- Se a rede cair entre as duas gravações, a entrada continua contando até a cirurgia ser salva.

## 12. Testes e aceitação
`tests/unit/surgeryRevenueSettlement.spec.js`, `tests/postgres/extraRevenueSurgerySettlement.spec.sql`, `tests/e2e/revenue-surgery-settlement.spec.js`.
