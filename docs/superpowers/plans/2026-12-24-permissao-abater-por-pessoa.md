# Permissão por pessoa para abater pagamentos do extrato

**Pedido:** liberar o abatimento para o Jonas e a Sumary, além da gestão e dos administradores.

**Antes:** só `admin` e `gestao` abatem, na tela e no banco.
**Depois:** `clinic_members.can_settle_revenues` libera cada pessoa. A liberação é por pessoa porque a Sumary e a Jessica têm o mesmo perfil (`equipe`), e só a Sumary foi pedida.

## Regras
- Liberado: abater uma entrada em cirurgia da própria clínica e desfazer o abatimento.
- Continua só com a gestão: confirmar ou desfazer “Pagamentos repetidos”.
- Só o dono e os administradores alteram a liberação (RLS de `clinic_members`).
- As demais travas do abatimento valem igual (conciliação, cobrança ativa, outra clínica).

## Mapa de propagação
| Ponto | Efeito |
|---|---|
| `extra_revenues.receipt_match` | trava aceita o membro liberado só para abater/desfazer |
| `financial_entries` / `financial_installments` | membro liberado grava a origem `extra_revenue`; Equipe volta a gravar a origem `surgery` |
| Totais, DRE, fluxo, a receber | nenhuma mudança de cálculo |

## Regressão corrigida
`financeiro_operacional_role.sql` (26/11) recriou `financial_source_allowed_for_current_user` sem a correção de `finance_role_access_equipe_surgery.sql` (12/11). O perfil Equipe gravava a cirurgia, mas o banco recusava o financeiro derivado.

## Publicação
1. Aplicar `supabase/member_revenue_settlement.sql`. O app lê a coluna nova ao entrar: publicar antes bloqueia os membros.
2. Publicar o app.
3. Marcar as pessoas em Configurações → Equipe.

## Testes
`tests/postgres/memberRevenueSettlement.spec.sql`, `tests/e2e/revenue-surgery-settlement.spec.js`.
