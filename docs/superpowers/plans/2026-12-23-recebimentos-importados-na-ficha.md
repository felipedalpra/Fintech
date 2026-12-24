# Recebimentos importados na ficha do paciente

Data: 2026-12-23 · Status: etapa 1 implementada; etapas 2 e 3 aguardam a clínica

## 1. Goal
Ao abrir um paciente, ver também o que ele pagou por entradas vindas da planilha.

## 2. Contexto do cliente
A Lunara (gestão) lança quase tudo por **Importar lançamentos**. A aba Financeiro da ficha só lia cirurgias e consultas, então entradas já ligadas ao paciente não apareciam. Decisões do Felipe em 23/12: o sistema sugere e a Lunara confirma; Jonas e Sumary veem os valores na ficha; prótese e malha são cobradas à parte; cadastros repetidos podem ser unificados.

## 3. Área e navegação
Financeiro → Importar lançamentos (confirmação na linha e aba **Entradas sem paciente**); Relacionamento → Pacientes → ficha → Financeiro.

## 4. Benchmark
Olist/Tiny: contato vinculado ao lançamento, com sugestão e confirmação humana.

## 5. Fluxo ideal
1. A planilha sobe; cada entrada mostra o paciente sugerido.
2. A gestão confirma, troca ou deixa sem paciente. A escolha fica salva no lote.
3. Ao aprovar, entrada, razão e paciente são gravados na mesma transação.
4. O que ficou sem paciente aparece em **Entradas sem paciente**.
5. A ficha lista os recebimentos ligados e marca os possíveis repetidos.

## 6. Modelo de dados e propagação
- `extra_revenues.patient_id` e `financial_entries.party_id` (já existiam). Escolha durante a revisão: `financial_import_lines.source_metadata.patientId`.
- Migração: `supabase/financial_import_patient_link.sql`, **antes** de publicar o app. É compatível com o app antigo.

| Muda | Não muda |
|---|---|
| Lista e “último pagamento” da ficha; paciente no título do razão | Valor, competência, vencimento, caixa, DRE, fluxo, metas, saldo da cirurgia |

## 7. Integrações
Nenhuma.

## 8. Permissões
Confirmar vínculo: admin e gestão (tela de importação). Ver na ficha: todos os perfis da clínica. Áreas de DRE e fluxo continuam restritas.

## 9. Mapa de arquivos
`src/lib/revenuePatientMatch.js`, `src/lib/patientReceivables.js`, `src/lib/patientNames.js`, `src/lib/statementImportReview.js`, `src/lib/financialImportStore.js`, `src/components/RevenuePatientPicker.jsx`, `src/components/RevenuePatientReview.jsx`, `src/components/FinancialImport.jsx`, `src/components/Patients.jsx`.

## 10. Tasks
- [x] Etapa 1: sugestão, confirmação, revisão das antigas e lista na ficha.
- [ ] Etapa 2 (aguarda a clínica): ligar a entrada à parcela da cirurgia, abater saldo uma única vez, resolver sinais repetidos, separar honorário, prótese e malha.
- [ ] Etapa 3: unificar cadastros repetidos sem apagar prontuário.

## 11. Checklist de fidedignidade
- Vínculo nunca é automático: nome cortado, homônimo e cadastro repetido exigem escolha.
- A lista fica separada do saldo, e a tela diz que ainda não abate.
- Possível repetido (mesmo valor, até 3 dias) é avisado, nunca descontado; cada recebimento explica no máximo uma entrada.
- Depois de aprovar, o app relê o paciente no banco e avisa se não foi gravado.
- Falha ao carregar pacientes é exibida como erro, não como lista vazia.

## 12. Testes e aceitação
`tests/unit/revenuePatientMatch.spec.js`, `tests/unit/patientReceivables.spec.js`, `tests/postgres/financialImportPatientLink.spec.sql`, `tests/e2e/revenue-patient-link.spec.js`.
