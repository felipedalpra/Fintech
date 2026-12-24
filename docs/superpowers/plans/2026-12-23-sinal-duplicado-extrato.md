# Sinal registrado na cirurgia e repetido no extrato

Data: 2026-12-23 · Status: implementada em `fix/sinal-duplicado-extrato`

## 1. Goal
Contar uma vez só o pagamento que está no atendimento e também veio do extrato.

## 2. Contexto do cliente
A Lunara confirmou que a planilha é o extrato bancário e que as mesmas pacientes estão nas cirurgias que ela registra. O sinal entrava duas vezes no DRE e no fluxo. Pedido do Felipe em 23/12.

## 3. Área e navegação
Financeiro → Importar lançamentos → **Pagamentos repetidos**.

## 4. Benchmark
Olist/Tiny: conciliação sugerida pelo sistema e confirmada por uma pessoa.

## 5. Fluxo ideal
1. O sistema lista entradas com o mesmo valor, até 3 dias de diferença e a mesma pessoa.
2. A gestão escolhe “É o mesmo pagamento” ou “São pagamentos diferentes”.
3. Confirmada, a entrada fica guardada e deixa de somar. Dá para desfazer.

## 6. Modelo de dados e propagação
`extra_revenues.receipt_match` guarda só a decisão. O efeito é derivado em `confirmedReceiptMatches`. No razão, o título da entrada fica `canceled`, sem arquivar.

| Muda após confirmar | Não muda |
|---|---|
| DRE, fluxo, metas, relatórios, assistente, conciliação (oferece só o sinal), soma da ficha | Valor e datas dos registros, total e saldo da cirurgia, contas a receber |

O caixa usa a data do recebimento registrada no atendimento.

## 7. Integrações
Nenhuma.

## 8. Permissões
Confirmar e desfazer: admin e gestão, garantido no banco. Entrada já conciliada precisa ter a conciliação desfeita antes.

## 9. Mapa de arquivos
`src/lib/revenueReceiptMatch.js`, `src/lib/financialLedger.js`, `src/lib/patientReceivables.js`, `src/lib/reportCatalog.js`, `src/lib/financeStoreRows.js`, `src/lib/financeStore.js`, `src/components/RevenueReceiptReview.jsx`, `src/components/FinancialImport.jsx`, `src/components/Patients.jsx`, `api/_lib/financialAssistant.js`, `supabase/extra_revenue_receipt_match.sql`.

## 10. Tasks
- [x] Sugestão, decisão, efeito nos totais e reversão.
- [ ] Publicar: migração primeiro, app depois.
- [ ] Prótese e malha: aguarda resposta do Jonas.

## 11. Checklist de fidedignidade
- Nada é confirmado sozinho, apagado ou arquivado.
- Se a cirurgia for cancelada, excluída ou o pagamento mudar, a entrada volta a contar e a tela avisa.
- Um recebimento explica no máximo uma entrada.

## 12. Testes e aceitação
`tests/unit/revenueReceiptMatch.spec.js`, `tests/unit/financeStoreRoundTrip.spec.js`, `tests/postgres/extraRevenueReceiptMatch.spec.sql`, `tests/e2e/revenue-patient-link.spec.js`.
