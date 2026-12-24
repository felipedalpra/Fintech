# Origem dos pacientes

**Pedido:** saber de onde vêm os pacientes (indicação, Instagram, WhatsApp), quem mais indica e, no Instagram, há quanto tempo a pessoa seguia antes de consultar ou operar. Indicadores no CRM e em Excel. Veio de uma cirurgiã plástica, pelo Felipe.

**Antes:** “Origem” era um texto na oportunidade, quase sempre preenchido como “auto” pela automação. “Indicado por”, na cirurgia, nunca era gravado.
**Depois:** a origem é da pessoa, perguntada uma vez, e alimenta indicadores.

## Regras
- Fonte única: `patient_origins`, uma linha por paciente ou contato. Só `save_patient_origin` grava pela tela.
- “Como conheceu” e “Por onde falou primeiro” são perguntas separadas: WhatsApp é canal, não origem.
- Quem indicou: paciente cadastrado ou outro nome. Homônimos aparecem com telefone.
- Nada é deduzido. Paciente antigo começa “sem origem”; só entram origens que a clínica já tinha escolhido no CRM.
- Responder grava na hora e nunca impede salvar consulta ou cirurgia. Se a leitura falhar, a pergunta não aparece.
- Pessoa = paciente, ou contato com oportunidade que não virou paciente. Cadastro arquivado sem atendimento fica de fora.
- Período = data de chegada: o registro mais antigo entre lead, cadastro, consulta e cirurgia.
- Consultou/operou = atendimento não cancelado com data até hoje. Procedimento ambulatorial não conta como cirurgia; aparece no Excel.
- Receita só para administração e gestão, na tela e no Excel. A equipe usa a tela “Origem”.

## Mapa de propagação
| Muda | Efeito |
|---|---|
| Origem na ficha, consulta, cirurgia, agenda, lead ou oportunidade | mesma linha da pessoa; “Origem do lead” acompanha |
| “Origem do lead” editada na tabela do CRM | atualiza a pessoa |
| Contato vira paciente | a origem vai junto; a do paciente, se houver, prevalece |
| Lead da Meta | origem “Anúncio”; o texto do lead não muda |
| Cirurgia, consulta ou entrada criada, editada ou cancelada | indicadores recalculados na abertura |
| DRE, fluxo, a receber, metas | nenhuma mudança |

## Fidedignidade
- [x] Totais derivados, nada salvo em paralelo
- [x] Receita sai do razão (`buildLedger`), por competência, sem cancelados nem entradas repetidas
- [x] Soma por origem + sem origem = total de pessoas (teste)
- [x] Receita por origem = receita do financeiro (teste)

## Publicação
1. Aplicar `supabase/patient_origins.sql`.
2. Publicar o app. Sem a tabela, as telas funcionam como antes e o painel avisa que não carregou.

## Testes
`tests/postgres/patientOrigins.spec.sql`, `tests/unit/patientOrigin.spec.js`, `tests/e2e/patient-origins.spec.js`.
