# 30 dias grátis com cartão no cadastro

**Pedido:** Felipe. Quem clica em assinar na landing deve cadastrar o cartão para começar, com 30 dias grátis, e o acesso passa a depender da assinatura.

**Antes:** a landing só levava ao cadastro; o acesso era total e sem prazo; o pagamento ficava escondido em Assinatura.
**Depois:** conta (sem confirmar o e-mail por enquanto, decisão de 24/12/2026), cartão no Checkout do Asaas, acesso. Primeira cobrança em 30 dias.

## Regras
- `access_policy = 'livre'`: todas as contas que existiam na aplicação da migração. Nada muda.
- `access_policy = 'cartao'`: contas novas. Sem cartão não há clínica nem acesso.
- Cobrança não paga: 7 dias de tolerância, depois bloqueio. Dados preservados.
- Cancelada: acesso até o fim do período. Voltar cobra a partir do dia seguinte (teste vale uma vez).
- Trocar cartão: novo cadastro no Asaas com a mesma data da próxima cobrança; a assinatura antiga só é encerrada depois que a nova é aceita. Se a antiga foi paga nesse meio tempo, a nova é descartada para não cobrar duas vezes.
- Cancelar: encerra no Asaas, remove cobranças abertas e mantém o acesso até o fim do período.
- A equipe segue a situação do dono e nunca cadastra cartão.
- Se a consulta de acesso falhar, o app abre: uma instabilidade não pode parar a clínica.

## Mapa de propagação
- Nenhum registro financeiro, clínico ou de paciente é lido ou alterado.
- `billing_accounts`: leitura no navegador; escrita só no servidor. A situação é derivada das cobranças do Asaas (`syncCardAccount`).
- `clinics`: criação exige conta livre ou cartão registrado.

## Limites conhecidos
- O bloqueio por atraso é na tela, não nas regras de cada tabela.
- Contas livres com assinatura antiga continuam tratando troca e cancelamento com a Zentri.

## Publicação
1. Aplicar `supabase/billing_card_trial.sql`.
2. Publicar o app.
3. No webhook do Asaas, incluir eventos `CHECKOUT_PAID`, `SUBSCRIPTION_DELETED` e `SUBSCRIPTION_INACTIVATED`, além dos de cobrança.
4. Conferir com um cadastro real antes de divulgar.

## Testes
`tests/unit/saasBillingCardTrial.spec.js`, `tests/e2e/subscription-gate.spec.js`, migração em Postgres descartável.
