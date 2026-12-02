# Alerta de pagamento pendente antes da cirurgia

Data: 2026-12-02

## 1. Goal

Avisar automaticamente quando um paciente com cirurgia marcada ainda não está com o pagamento
quitado perto da data da cirurgia — um aviso mais leve 4 dias antes, e um alerta mais forte
48 horas antes — para a equipe conseguir cobrar/resolver antes do dia, sem precisar abrir a ficha
de cada paciente manualmente para descobrir isso.

## 2. Contexto do cliente

Pedido da Dra. Vitória (02/12/2026): toda cirurgia marcada precisa estar com o pagamento quitado
48h antes da data. Ela pensou em algo no estilo "aba de pendências/avisos no dashboard", com dois
níveis — aviso 4 dias antes, alarme 48h antes — e deixou a forma de implementar a critério do
agente.

**Decisões tomadas durante o brainstorming:**
- Quem vê: todos os perfis (Admin/Gestão/Equipe), não só quem vê o financeiro completo — é o Jonas
  (perfil `concierge`, cadastra os valores/orçamento do paciente) quem mais precisa agir sobre isso.
- Alcance: só interno (sininho + painel). Sem WhatsApp automático de cobrança para o paciente —
  ficaria fora de escopo e é sensível demais pra disparar perto de uma cirurgia sem revisão humana.
- Achado de acesso: `equipe` e `concierge` **não têm** `'dashboard'` em `ROLE_ACCESS`
  (`src/lib/roleAccess.js`) — não abrem essa tela hoje. Por isso o aviso **precisa** estar no
  sininho (que é global, aparece em qualquer tela) para alcançar Jonas/Sumary; o card no Dashboard
  é um reforço visual para quem já vê a tela (Admin/Gestão).
- `surgeries.date` é o único campo confiável (granularidade de dia); `start_time` existe mas só é
  preenchido quando a cirurgia foi sincronizada pelo Google Calendar — não dá pra contar com ele.
  "48 horas antes" é aproximado como "até 2 dias de calendário antes"; "4 dias antes" como "até 4
  dias de calendário antes".

## 3. Área e lugar na navegação

Nenhuma tela nova. Dois pontos de leitura do mesmo cálculo:
- Sino de notificações (`src/components/NotificationBell.jsx`), nova seção "Cirurgias", visível
  para todos os perfis (sem gate de `canFinance`).
- Dashboard (`src/components/Dashboard.jsx`), novo card, visível só para quem acessa essa tela
  (Admin/Gestão).

## 4. Benchmark e o que copiar

Nenhum benchmark externo — ajuste segue o padrão já existente no próprio sininho
(`computeFinancialAlerts`/`useFinancialAlerts`: níveis `warning`/`danger` por limiar de data,
chave estável por alerta, "marcar como lido" persistido em `notification_state`).

## 5. Fluxo ideal

1. Toda vez que o app carrega os dados (`data.surgeries`), calcula se alguma cirurgia futura (ou já
   passada) está com saldo em aberto (`paymentScheduleFlow(...).openAmount > 0`) e não cancelada.
2. Se a data da cirurgia está a ≤4 dias e >2 dias: nível **aviso** (amarelo).
3. Se está a ≤2 dias (ou já passou e continua sem pagamento): nível **alarme** (vermelho) — não
   desaparece silenciosamente só porque a data já passou; continua alertando até ser quitado.
4. Aparece no sino (nova seção "Cirurgias", para todo perfil) e no card do Dashboard (Admin/Gestão).
5. Clicar no item leva para a tela de Pacientes.

## 6. Modelo de dados e propagação

Nenhuma tabela nova, nenhuma escrita em registro-fonte — é puramente leitura/derivação sobre
`data.surgeries` e `data.patients`, já carregados pelo app.

Nova função pura `computeSurgeryPaymentAlerts(data, todayISO)` em
`src/lib/surgeryPaymentAlerts.js`:
- Ignora cirurgia com `paymentStatus === 'cancelado'` ou sem `date`.
- Usa `paymentScheduleFlow(record.totalValue, record).openAmount` — a MESMA função canônica que
  Finance (A receber) e a ficha do paciente já usam. Nunca recalcula "quitada" de outro jeito.
- `daysUntil = diffCalendarDays(record.date, todayISO)` (negativo = já passou).
- Tier mutuamente exclusivo: `alarm` se `daysUntil <= 2`, senão `warning` se `daysUntil <= 4`,
  senão nenhum alerta.
- Chave por alerta inclui o tier (`surgery-payment-<id>-<tier>`), para que marcar o "aviso" como
  lido não esconda o "alarme" quando a cirurgia entrar na janela de 48h — são chaves diferentes.

**Mapa de propagação:** nenhuma — leitura derivada, sem escrever em `surgeries`, `patients` nem em
nenhuma tabela financeira.

## 7. Pontos de integração/automação

Nenhuma automação de backend/cron. Cálculo client-side, recalculado a cada carregamento de `data`
(mesmo padrão do resto do sino) — reflete uma baixa de pagamento imediatamente, sem esperar um job
diário.

## 8. Permissões

Nova seção do sino **não** gated por `canFinance` — todos os perfis (admin, gestao, financeiro,
concierge, equipe) veem. O card do Dashboard usa o gate de acesso à própria tela que já existe
(`ROLE_ACCESS` não lista `'dashboard'` para `equipe`/`concierge`), então naturalmente só
Admin/Gestão o veem ali — mas eles também recebem pelo sino, que é global.

## 9. Mapa de arquivos

- `src/lib/surgeryPaymentAlerts.js` (novo) — função pura `computeSurgeryPaymentAlerts`.
- `tests/unit/surgeryPaymentAlerts.spec.js` (novo).
- `src/components/NotificationBell.jsx` — novo hook `useSurgeryPaymentAlerts` + nova seção
  "Cirurgias" no painel, fora do gate `canFinance`.
- `src/components/Dashboard.jsx` — novo card "Cirurgias com pagamento pendente".
- `CHANGELOG.md`.

## 10. Tasks

1. TDD: `computeSurgeryPaymentAlerts` — casos: cirurgia quitada (sem alerta), cirurgia cancelada
   (sem alerta mesmo com saldo aberto), cirurgia a 4 dias sem pagamento (`warning`), a 2 dias/já
   vencida sem pagamento (`alarm`), cirurgia a 10 dias (sem alerta ainda), ordenação por urgência.
2. Hook + seção no sino, com persistência de "lido" por `notification_state.surgeryPayments`.
3. Card no Dashboard.
4. Atualizar `CHANGELOG.md`.

## 11. Checklist de fidedignidade

1. **Soma bate?** Não aplicável (não soma valores novos — usa `openAmount` que já vem do razão).
2. **Propagou?** Não há propagação a registro-fonte — é leitura.
3. **As 3 datas?** Usa `date` (data clínica da cirurgia) só para contar dias, não mistura com
   competência/vencimento/caixa.
4. **Sem órfão:** nenhum dado novo é criado.
5. **Estados de pagamento:** reaproveita `paymentScheduleFlow`, nunca reimplementa "quitada".
6. **Teste automatizado:** task 1.
7. Sem mock de dado financeiro — usa os mesmos registros que Finance/patientReceivables já leem.

## 12. Testes e aceitação

- `npm run test:unit` cobrindo os casos da task 1.
- Verificação manual: cirurgia com saldo aberto a 3 dias aparece como aviso amarelo no sino (todos
  os perfis) e no card do Dashboard (Admin/Gestão); ao marcar pagamento como pago na ficha do
  paciente, o alerta desaparece na próxima atualização dos dados.
- `CHANGELOG.md` atualizado no mesmo commit da implementação.
