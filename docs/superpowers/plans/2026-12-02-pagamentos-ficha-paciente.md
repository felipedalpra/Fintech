# Pagamentos na ficha do paciente

## 1. Goal

Na ficha do paciente (aba Financeiro), mostrar a data e a referência do último pagamento feito, listar as parcelas pendentes desse paciente e permitir dar baixa nelas sem sair da ficha — hoje a aba é só leitura e não detalha parcelas.

## 2. Contexto do cliente

Pedido do Felipe (2026-12-02), em nome da operação da clínica: quando abrem a ficha de um paciente, a equipe quer ver quando ele pagou por último, o que esse pagamento se refere, o que ainda está pendente, e poder confirmar o pagamento ali mesmo — do jeito que já é possível fazer na tela Financeiro.

## 3. Área e lugar na navegação

Área Pacientes/CRM. Fica dentro do drawer do paciente, aba "Financeiro" (já existe, vai ser estendida).

## 4. Benchmark e o que copiar

Não aplicável — é extensão de uma tela já existente, não inspirada em benchmark externo.

## 5. Fluxo ideal

1. Usuário (admin, gestão ou equipe) abre a ficha de um paciente e vai na aba Financeiro.
2. No topo, vê um card "Último pagamento": data, valor, forma de pagamento e referência (ex.: "Cirurgia: Mamoplastia · R$ 8.000,00 · Pix · 12/11/2026"). Se não houver nenhum, mostra "Nenhum pagamento registrado".
3. Abaixo, vê "Pendente": lista de parcelas abertas (cirurgia/consulta), cada uma com valor, vencimento e referência.
4. Em cada parcela pendente, clica em "Marcar como pago" → abre o mesmo miniformulário que a tela Financeiro usa (forma de pagamento + data do recebimento) → confirma.
5. A parcela sai da lista de pendentes, o card de "Último pagamento" atualiza, e a mudança já aparece em Finance.jsx → Contas a Receber e no Dashboard, pois é o mesmo registro.
6. A lista de registros (cirurgia/consulta) que já existe hoje na aba continua, mas o badge de status passa a refletir parcelas pagas/total quando houver parcelamento (ex.: "2/3 parcelas pagas").

## 6. Modelo de dados e propagação

Nenhuma tabela ou campo novo. Tudo já existe em `surgeries`/`consultations`: `receiptSettlements`, `paymentStatus`, `paymentDate`. A leitura e a escrita passam a reusar as mesmas funções canônicas que `Finance.jsx` já usa (`paymentScheduleFlow` para ler parcelas pagas/pendentes; a lógica de baixa, extraída para um módulo compartilhado).

**Mapa de propagação:** dar baixa numa parcela pela ficha do paciente propaga automaticamente para:
- Finance.jsx → Contas a Receber (a parcela derivada do razão desaparece, pois é o mesmo registro)
- Dashboard / KPIs de caixa do período
- Total financeiro do próprio paciente (já deriva de `patientSurgeries`/`patientConsultations`)
- DRE / competência: não muda — a competência já foi reconhecida na criação do lançamento; só o caixa muda

**Risco conhecido, não tratado nesta feature:** condição de corrida se dois usuários derem baixa na mesma parcela quase simultaneamente — risco preexistente de qualquer edição concorrente no app, não introduzido por esta feature.

**Fora de escopo:** `extraRevenues` ("outra receita") pode opcionalmente ter `patientId`, mas não aparece na aba Financeiro hoje e é um caso raro — não entra nesta entrega.

## 7. Pontos de integração/automação

Nenhum. Não envolve WhatsApp, boleto, OFX, Google ou assinatura.

## 8. Permissões

Visualização do card e da lista de pendentes: qualquer perfil que já acessa a ficha do paciente (Admin, Gestão, Equipe) — mesma regra de hoje, pois valores de paciente já são visíveis a todos esses perfis.

Ação de "Marcar como pago": Admin, Gestão **e** Equipe (decisão do Felipe em 2026-12-02 — Jonas já lida com valores de paciente no dia a dia, então também pode confirmar pagamento).

## 9. Mapa de arquivos

- `src/lib/receivableSettlement.js` (novo) — extrai de `Finance.jsx` as funções puras `settleReceivableInstallment` e uma nova `applyReceivableSettlement(data, item, paymentMethod, receivedDate)` cobrindo as origens `cirurgia` e `consulta`.
- `src/lib/patientReceivables.js` (novo) — `buildPatientReceivables(patient, { surgeries, consultations })`, usando `paymentScheduleFlow`, devolve `{ lastPayment, pendingInstallments }`.
- `src/components/Finance.jsx` — passa a importar `settleReceivableInstallment`/a parte extraída de `applyMarkReceivableAsPaid` do novo módulo, sem mudar comportamento. Extrai também o miniformulário de confirmação de pagamento (forma de pagamento + data) para um componente compartilhado, se ainda não for trivialmente reutilizável como está.
- `src/components/Patients.jsx` — recebe `setData` como prop (já passado por `FinanceWorkspace.jsx`, só não usado hoje); aba Financeiro ganha o card "Último pagamento", a lista "Pendente" com botão de baixa, e o badge por registro passa a refletir parcelas pagas/total.
- `src/pages/FinanceWorkspace.jsx` — nenhuma mudança esperada (já passa `setData` genericamente para todas as páginas via `<Page data={safeData} setData={setData} .../>`); confirmar durante a implementação.
- `CHANGELOG.md` — entrada obrigatória em `Added`/`Changed`.

## 10. Tasks

1. Criar `src/lib/receivableSettlement.js`, movendo `settleReceivableInstallment` de `Finance.jsx` e extraindo a branch de `cirurgia`/`consulta` de `applyMarkReceivableAsPaid` para `applyReceivableSettlement`.
2. Atualizar `Finance.jsx` para importar do novo módulo, sem mudar comportamento (teste de regressão garante isso).
3. Criar `src/lib/patientReceivables.js` com `buildPatientReceivables`.
4. Testes unitários dos dois módulos novos (ver seção 12).
5. Atualizar `Patients.jsx`: receber `setData`, montar o card "Último pagamento" e a lista "Pendente" com ação de baixa (reaproveitando o miniformulário de confirmação), ajustar o badge por registro para refletir parcelas.
6. Gate de permissão do botão de baixa (admin/gestão/equipe) usando o `role` já disponível via `useUserRole()`.
7. Teste e2e: baixa pela ficha do paciente propaga para Contas a Receber em Finance.jsx.
8. Atualizar `CHANGELOG.md`.

## 11. Checklist de fidedignidade

- [x] Mapeada a propagação antes de editar (seção 6).
- [x] Fonte única preservada: nenhum total armazenado em paralelo; tudo deriva de `paymentScheduleFlow`/`receiptSettlements` já existentes.
- [x] Três datas respeitadas: baixa grava `settlementDate`/caixa; não toca em competência.
- [x] Teste de consistência cross-módulo planejado (baixa na ficha → desaparece em Contas a Receber).

## 12. Testes e aceitação

- Unit: `buildPatientReceivables` — cirurgia parcialmente paga retorna `lastPayment` e `pendingInstallments` corretos.
- Unit: `applyReceivableSettlement` — baixa numa parcela produz o mesmo `receiptSettlements`/`paymentStatus` que o código anterior de `Finance.jsx` produzia (prova que a extração não mudou comportamento).
- E2E: abrir ficha de paciente com cirurgia parcelada, dar baixa numa parcela, navegar para Finance.jsx → Contas a Receber e confirmar que a parcela não aparece mais.
- `npm run test:unit` sem regressão nos testes existentes de `Finance.jsx`/`financialMetrics`.
- `CHANGELOG.md` atualizado no mesmo commit.
