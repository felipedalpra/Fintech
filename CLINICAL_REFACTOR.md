# Reformulação do módulo clínico

### Segunda rodada — auditoria e primeira entrega de experiência (2026-12-01)

Antes de alterar o código, a implementação atual foi comparada com o protótipo HTML anterior e com os vídeos de referência do Easy. O diagnóstico foi:

- Já implementado e preservado: ciclo persistente de atendimento com recuperação e autosave; contexto do paciente e alertas; ferramentas clínicas; histórico lateral; editor rico para evolução; documentos canônicos para prescrições e exames; protocolos versionados; estados reais de assinatura, PDF e impressão; agenda, pacientes, pendências e central de documentos.
- Ainda distante da referência: o atendimento estava aninhado no shell administrativo; havia excesso de elementos de ERP dentro da consulta; o editor não ocupava a maior parte da janela; o histórico não tinha rolagem própria; e as ações de contexto ficavam escondidas na lateral.

Esta primeira entrega da segunda rodada mantém as mesmas entidades e contratos de persistência, mas muda o modo de utilização:

- o workspace fica `position: fixed` e ocupa a janela inteira apenas durante o atendimento;
- o scroll do shell administrativo é bloqueado enquanto a consulta está aberta;
- a barra superior mantém paciente, alertas compactos, autosave, histórico e finalização;
- a sidebar mostra exclusivamente ferramentas clínicas, com a reordenação retirada da superfície da consulta;
- editor e histórico possuem áreas de rolagem independentes, preservando o espaço de escrita;
- o botão de histórico ficou disponível no cabeçalho, sem remover o painel lateral.
- o editor ganhou uma faixa documental comum com ferramenta ativa, descrição e ações contextuais de histórico/revisão, antes de anamnese, evolução, prescrição ou exames.
- o editor de receituário simples passou a manter várias receitas independentes em abas, sem misturar itens entre elas; a emissão de cada aba continua passando pelo RPC canônico e vinculando o documento ao atendimento.
- o painel lateral passou a consultar a biblioteca persistida em abas de Modelos e Protocolos. A busca usa versões ativas da clínica e a aplicação só preenche rascunhos nos editores compatíveis, sem emissão automática.
- a finalização deixou de encerrar silenciosamente a tela: depois da RPC de fechamento, o workspace mostra uma etapa de entrega com registros e documentos vinculados, e encaminha para a Central de Documentos sem disparar assinatura, impressão ou compartilhamento automaticamente.
- as ferramentas de rascunho passaram a compartilhar um editor rico compacto, com formatação básica e listas. O valor continua no mesmo `draft.toolDrafts` do atendimento, permitindo recuperação automática sem criar entidade duplicada.
- o painel contextual passou a disponibilizar modelos compatíveis também para avaliação corporal, nutrição, metas, gasto energético, orientações, cirurgia, laudos e declarações. Cada destino recebe apenas os campos pertinentes e mantém a aplicação como rascunho revisável.

Não houve migration, alteração de API, duplicação de documento ou escrita em produção nesta etapa.

## Estado da implementação

### Etapa 1 — workspace e ciclo de vida persistido (2026-11-30)

- Criado um workspace de atendimento integrado à ficha clínica existente.
- O atendimento pode ser iniciado pela agenda ou pelo botão `Iniciar atendimento` da ficha do paciente.
- Cabeçalho fixo com paciente, tipo de atendimento, alertas clínicos e indicador de recuperação do estado de navegação.
- Menu lateral com ferramentas clínicas reordenáveis durante a sessão.
- Painel central reutiliza os componentes persistentes existentes: anamnese, evolução, receitas/exames, plano de tratamento, histórico e arquivos clínicos.
- Painel lateral mostra a linha do tempo do paciente sem abandonar o atendimento.
- A evolução clínica reutiliza um editor rico com formatação, modelos, desfazer/refazer e visualização documental; a persistência continua passando pela RPC imutável existente.
- O atendimento agora é uma entidade aditiva em `clinical_encounters`, relacionada ao paciente e, quando possível, ao compromisso canônico da agenda (`consultations` ou `surgeries`).
- Iniciar atendimento é idempotente por clínica, paciente/origem e requisição: um atendimento aberto é retomado em vez de duplicado.
- O rascunho de contexto (ferramenta ativa e ordem da sidebar) é salvo no servidor com versão, revisão append-only e eventos de auditoria; não depende mais de `sessionStorage`.
- A URL contém o identificador do atendimento, permitindo recuperar a consulta após recarregar a página ou voltar ao módulo.
- A revisão de finalização fecha o atendimento no servidor sem alterar prontuários ou documentos já emitidos.

### Validação da etapa 1

- 2/2 cenários E2E executados nesta etapa passaram: entrada pelo atendimento da agenda e gravação imutável de evolução com o editor rico.
- O cenário E2E do workspace também cobre avaliação corporal e plano alimentar, confirmando que dois rascunhos persistem juntos sem sobrescrita.
- 59/59 testes unitários clínicos focados passaram, incluindo o contrato das migrations de atendimento, vínculos e contexto, a sanitização do editor rico e a persistência dos rascunhos das ferramentas complementares.
- `npm run build` passou.
- `supabase db lint --local --level error --fail-on error` não pôde ser concluído porque não há Postgres local escutando em `127.0.0.1:54322`; a migration ainda não foi aplicada nem validada contra o banco real.
- A suíte completa de `clinical-records.spec.js` ainda possui uma falha de assinatura BRy já existente (o teste espera a ação mesmo com a integração desabilitada) e uma ocorrência intermitente de carregamento da agenda; o cenário da agenda passou quando executado isoladamente e junto dos cenários essenciais.

### Etapa 2 — refinamento de usabilidade (2026-11-30)

- As ferramentas foram agrupadas visualmente em Consulta, Conduta, Avaliação, Cirurgia e Documentos, mantendo os mesmos IDs, componentes e persistência do atendimento.
- A área central foi ampliada e os campos de texto dos rascunhos passaram a oferecer mais espaço vertical e melhor legibilidade para anotações clínicas longas.
- O histórico rápido ganhou controle de recolhimento e continua disponível durante a consulta, inclusive quando a tela reduz a navegação lateral.
- Nenhuma migration, entidade clínica ou integração externa foi alterada nesta etapa.

### Validação da etapa 2

- 24/24 testes unitários focados em atendimento, rascunhos, contexto e workspace passaram.
- O build de produção passou com `npm run build`.
- O E2E no Chromium passou validando a abertura do atendimento, os cinco grupos da sidebar, o recolhimento/reabertura do histórico em viewport móvel e o autosave de avaliação corporal e plano alimentar.
- A suíte completa `tests/e2e/clinical-records.spec.js` passou com 6/6 cenários, incluindo emissão de exames, classificação de item de receita, assinatura em lote BRy, evolução, anamnese e bloqueios de acesso.
- A execução ampla filtrada por `clinical` teve 175 testes aprovados e 27 falhas já existentes concentradas no backend da assinatura BRy; nenhuma falha apontou para os arquivos desta etapa.
- A agenda passou a oferecer navegação por dia, visão semanal e filtros de tipo, sempre derivados das consultas e cirurgias já carregadas; não houve escrita ou alteração de dados durante a navegação.
- Receitas passaram a classificar cada item como medicamento, manipulado, injetável ou suplemento. A classificação é armazenada no JSON canônico do documento e mantém compatibilidade com itens antigos sem categoria.
- A Central de Documentos foi simplificada: o título permanece somente no cabeçalho externo do módulo e o conteúdo interno começa pela busca e pelas ações, evitando duplicidade visual.

### Etapa 3 — central operacional de atendimentos (2026-11-30)

- A sidebar clínica foi aproximada do fluxo operacional de referência: Agenda, Atendimentos, Pacientes, Pendências, Modelos e protocolos e Documentos.
- `Atendimentos` agora é uma central dedicada para listar sessões reais em andamento, aguardando retomada e finalizadas, com busca, filtros, última gravação e acesso à ficha do paciente.
- `Novo atendimento` está disponível na sidebar e na própria central. O diálogo permite localizar um paciente por nome, telefone, e-mail ou CPF antes de iniciar uma sessão avulsa.
- A central reutiliza a entidade e a RPC existentes de `clinical_encounters`; uma sessão aberta para a mesma origem continua sendo retomada, evitando duplicidade.
- A listagem projeta somente metadados operacionais e nunca copia o `draft` ou conteúdo clínico para o índice visual.
- Nenhuma migration nova, entidade paralela ou alteração de dados existentes foi criada nesta etapa.

### Validação da etapa 3

- 17/17 testes unitários focados em índice, contrato de `clinical_encounters`, vínculos e rascunhos passaram.
- 1/1 E2E dedicado da central passou: lista, filtro de status, abertura do seletor de paciente e cancelamento sem gravação.
- A suíte `tests/e2e/clinical-records.spec.js` passou com 7/7 cenários, incluindo agenda, workspace, documentos, assinatura, anamnese e a nova central de atendimentos.
- A suíte unitária clínica ampla passou com 174/201 testes; 27 falhas continuam concentradas nos contratos antigos da integração BRy e não envolvem os arquivos desta etapa.
- `npm run build` passou após a implementação e o diff não apresenta erro de whitespace.
- A interface foi aberta no Chrome local com UUID de teste válido; sidebar, CTA `Novo atendimento`, grupos clínicos, busca, filtros e estado de fontes foram conferidos visualmente sem iniciar ou salvar atendimento.

### Impacto de dados e migrations

- Não há migration para aplicar nesta etapa. A implementação depende das migrations de atendimento já documentadas abaixo (`clinical_encounters_foundation.sql`, `clinical_encounter_links.sql` e `clinical_encounter_context.sql`) no ambiente que será homologado.
- Não houve `insert`, `update`, finalização, assinatura, envio ou exclusão em produção durante a implementação e a validação automatizada.

## Decisões

- O protótipo HTML anexado foi usado como referência de layout, hierarquia e navegação. Ele declara dados fictícios e ações de assinatura/envio simuladas; essas simulações não foram levadas para a aplicação real.
- Foi criada somente a camada de ciclo de vida `clinical_encounters`; a agenda, o prontuário, os documentos, os arquivos, os protocolos e o plano terapêutico continuam sendo as fontes canônicas de seus próprios dados.
- A migration é não destrutiva e não migra nem duplica registros existentes. Os RPCs derivam a clínica de `data_owner_id()` e validam o vínculo paciente/origem no backend.
- O autosave desta etapa persiste o contexto e o rascunho comum do workspace. Os conteúdos específicos continuam sendo gravados pelos módulos canônicos atuais até a próxima etapa de editor/sections.
- A segunda migration `clinical_encounter_links.sql` associa os IDs retornados pelos módulos canônicos ao atendimento, validando clínica e paciente no backend; não há cópia de conteúdo nem atualização destrutiva.
- A migration `clinical_encounter_context.sql` expõe somente os vínculos do atendimento atual, permitindo revisão contextual sem abrir uma nova busca ampla de dados clínicos.
- A revisão consulta os últimos estados de assinatura apenas dos documentos vinculados ao atendimento; assinatura, impressão e compartilhamento continuam separados e não são disparados pelo fechamento.
- A Central de Documentos agora imprime ou abre o fluxo nativo de “Salvar como PDF” para pedidos e receitas usando os dados persistidos do próprio documento. PDFs anexados não são copiados: continuam sendo visualizados pela área privada de arquivos.
- As ferramentas complementares do workspace deixaram de ser placeholders: avaliação corporal, plano alimentar, metas, gasto energético, orientações, planejamento cirúrgico, laudos e atestados usam o rascunho versionado do atendimento com indicação clara de revisão; não há emissão automática nem conduta confirmada pelo modelo.
- A RPC de autosave também faz merge por ferramenta no banco, evitando que gravações concorrentes substituam rascunhos de outra ferramenta; a correção incremental está em `supabase/clinical_encounter_tool_drafts.sql`.

## Reaproveitamento identificado

- `ClinicalRecords.jsx`: roteamento e seleção de paciente.
- `MedicalRecord.jsx`: evolução auditada e adendos via RPC.
- `ClinicalAnamnesis.jsx`: anamnese persistida.
- `ClinicalDocuments.jsx` e `ClinicalWorkspaceViews.jsx`: receitas, pedidos de exames, documentos e central BRy.
- `ClinicalAssets.jsx`: fotos e documentos clínicos com validação de upload.
- `ClinicalTreatmentPlan.jsx`: plano de tratamento e retorno.
- `ClinicalProtocols.jsx`: aplicação de protocolos existentes.
- `clinicalWorkspaceIndex*`: índice longitudinal e pendências reais.

## Pendências e limitações

- É necessário aplicar `supabase/clinical_encounters_foundation.sql` no ambiente Supabase antes de homologar a nova entrada no workspace.
- Também é necessário aplicar `supabase/clinical_encounter_links.sql` para que evoluções, anamneses, documentos e planos criados dentro do workspace apareçam associados ao atendimento.
- Para exibir os vínculos no painel e na revisão, aplicar também `supabase/clinical_encounter_context.sql`.
- A finalização ainda não consolida automaticamente cada ferramenta nem dispara emissão em lote. O fluxo BRy existente continua sendo acessado pela Central de Documentos e respeita a regra atual de lote.
- Personalização por clínica, biblioteca versionada de modelos e ordem persistida ainda precisam de contrato de dados e permissões backend antes de serem ativadas.
- A biblioteca central de modelos ainda não foi convertida nesta etapa em uma tela única no padrão de busca/categorias/favoritos/arquivamento; a navegação aponta para o módulo existente de protocolos e documentos até esse contrato ser concluído.
- Ferramentas sem componente persistente atual (por exemplo, avaliação corporal e planejamento cirúrgico) aparecem como pontos de extensão, sem salvar dados fictícios.

## Próxima etapa recomendada

Ligar os componentes clínicos a `encounter_id` de forma opcional, criar o editor rico por sections e concluir a revisão com checklist, documentos selecionados, central de impressão/envio e estados independentes de assinatura.
