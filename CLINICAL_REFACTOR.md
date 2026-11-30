# Reformulação do módulo clínico

## Estado da implementação

### Etapa 1 — workspace e ciclo de vida visual (2026-11-30)

- Criado um workspace de atendimento integrado à ficha clínica existente.
- O atendimento pode ser iniciado pela agenda ou pelo botão `Iniciar atendimento` da ficha do paciente.
- Cabeçalho fixo com paciente, tipo de atendimento, alertas clínicos e indicador de recuperação do estado de navegação.
- Menu lateral com ferramentas clínicas reordenáveis durante a sessão.
- Painel central reutiliza os componentes persistentes existentes: anamnese, evolução, receitas/exames, plano de tratamento, histórico e arquivos clínicos.
- Painel lateral mostra a linha do tempo do paciente sem abandonar o atendimento.
- O estado de paciente/ferramenta é recuperável na sessão do navegador; nenhum conteúdo clínico é copiado para `localStorage` ou `sessionStorage`.
- A revisão de finalização foi adicionada como ponto de entrada para o fluxo futuro de consolidação, emissão e assinatura.

### Validação da etapa 1

- 5/5 cenários E2E essenciais de agenda, entrada no workspace, evolução, anamnese, falha de auditoria e preservação do prontuário passaram.
- 43/43 testes unitários clínicos focados passaram.
- `npm run build` passou.
- A suíte completa de `clinical-records.spec.js` ainda possui uma falha de assinatura BRy já existente (o teste espera a ação mesmo com a integração desabilitada) e uma ocorrência intermitente de carregamento da agenda; o cenário da agenda passou quando executado isoladamente e junto dos cenários essenciais.

## Decisões

- O protótipo HTML anexado foi usado como referência de layout, hierarquia e navegação. Ele declara dados fictícios e ações de assinatura/envio simuladas; essas simulações não foram levadas para a aplicação real.
- Não foi criada uma entidade paralela de atendimento nesta etapa. A agenda, o prontuário, os documentos, os arquivos, os protocolos e o plano terapêutico continuam sendo as fontes canônicas.
- Não houve alteração em `api/*` ou `supabase/*`. Isso preserva os contratos atuais enquanto o ciclo de vida persistido do atendimento e os estados independentes de emissão/assinatura são especificados.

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

- A persistência do rascunho clínico e a recuperação entre dispositivos ainda dependem de uma migration/RPC transacional; por segurança, esta etapa recupera somente o contexto de navegação da sessão.
- A finalização ainda não consolida um novo estado de atendimento nem dispara emissão em lote. O fluxo BRy existente continua sendo acessado pela Central de Documentos e respeita a regra atual de lote.
- Personalização por clínica, biblioteca versionada de modelos e ordem persistida ainda precisam de contrato de dados e permissões backend antes de serem ativadas.
- Ferramentas sem componente persistente atual (por exemplo, avaliação corporal e planejamento cirúrgico) aparecem como pontos de extensão, sem salvar dados fictícios.

## Próxima etapa recomendada

Definir, com base nos contratos já existentes, uma migration aditiva para rascunhos de atendimento, versões e eventos de finalização; depois ligar o autosave real e o fluxo de revisão à emissão/assinatura sem alterar documentos finalizados.
