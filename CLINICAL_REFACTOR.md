# Reformulação do módulo clínico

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
- Ferramentas sem componente persistente atual (por exemplo, avaliação corporal e planejamento cirúrgico) aparecem como pontos de extensão, sem salvar dados fictícios.

## Próxima etapa recomendada

Ligar os componentes clínicos a `encounter_id` de forma opcional, criar o editor rico por sections e concluir a revisão com checklist, documentos selecionados, central de impressão/envio e estados independentes de assinatura.
