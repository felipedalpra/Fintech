# Cirurgião da clínica no cadastro de cirurgia e consulta

**Pedido:** ao registrar cirurgia ou consulta, escolher o cirurgião cadastrado na clínica em vez de digitar.

**Antes:** texto livre na cirurgia; sem campo na consulta nem na Agenda.
**Depois:** seleção com o profissional cadastrado na clínica, já escolhido em registros novos.

## Regras
- Fonte única: `clinics.clinical_professional_name`, lida por `clinic_surgeon_name()`. Vale para toda a equipe, inclusive sem acesso clínico, e devolve só o nome da própria clínica.
- “Outro cirurgião (digitar)” cobre profissional de fora; “Não informado” deixa vazio.
- Registro antigo mantém o que tinha: nome diferente aparece na lista e campo vazio continua vazio.
- Sem profissional cadastrado, o campo continua livre.
- Procedimentos ambulatoriais continuam sem esse campo.

## Mapa de propagação
| Ponto | Efeito |
|---|---|
| `surgeries.surgeon` / `consultations.surgeon` (nova) | grava o nome escolhido |
| Cirurgias, Consultas e Agenda | mesmo campo (`SurgeonField`) |
| Excel e relatório de consultas | nova coluna “Cirurgião” |
| Totais, DRE, fluxo, a receber | nenhuma mudança |

Fora do escopo: atendimento criado pelo assistente de IA continua sem cirurgião.

## Publicação
1. Aplicar `supabase/clinic_surgeon.sql`. O app grava a coluna nova: publicar antes faria a gravação de consultas falhar.
2. Publicar o app.

## Testes
`tests/postgres/clinicSurgeon.spec.sql`, `tests/e2e/surgeon-field.spec.js`, `tests/e2e/calendar-experience.spec.js`, `tests/unit/financeStoreRoundTrip.spec.js`, `tests/unit/attendanceListExport.spec.js`.
