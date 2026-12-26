# Clínico: prescrição integrada, visualização e Íris

**Pedido:** a prescrição da Memed estava separada da plataforma (outra aba), com lugares repetidos e fora da marca; incluir a Íris com segurança.

## Comportamento

| Antes | Depois |
|---|---|
| Memed abria por cima ou em outra aba | Abre na área da ficha, com paciente, alergias e em uso visíveis |
| Receita aberta em outra aba | Visualizador na tela: imprimir, baixar, enviar pelo WhatsApp |
| Vários botões e filtros para o mesmo fim | Um “Prescrever”, uma busca, um filtro por tela |
| PDF, assinatura e exclusão perdidos | Gravados em `clinical_document_provider_events` |

## Mapa de propagação

- Emissão: `clinical_documents` (imutável) → lista da ficha, Documentos, linha do tempo, Íris, vínculo com o atendimento.
- Arquivo e assinatura: evento `document_file` → selo da ficha e de Documentos, visualizador. O PDF fica em `clinical_assets` e não aparece de novo em Fotos e anexos.
- Exclusão na Memed: evento `prescricaoExcluida` → some das listas, da linha do tempo e da Íris. O registro original é preservado.
- Dados do paciente completados ao prescrever: `patients` → ficha e cadastro.
- Financeiro: nenhum impacto.

## Fidedignidade e segurança

- O gatilho que torna o documento imutável não foi alterado; não há migração.
- “Assinada digitalmente” só aparece com confirmação da Memed.
- Falha ao ler alergias ou histórico é dita como falha, nunca como “nenhuma”.
- A Íris do clínico não faz requisições: lê só o que a ficha já carregou.
- Envio ao paciente só depois de “Enviar agora”; repetir usa o mesmo identificador.
- Trocar de clínica sem recarregar bloqueia a prescrição, para não usar o prescritor errado.

## Limites

- A Memed exige 820 px de largura; no celular ela abre em tela cheia.
- Dentro da Memed só a cor é personalizável. A assinatura pode abrir a janela do certificado.
- O encaixe final precisa ser conferido com uma conta Memed real.

## Testes

`npm run test:unit`, `npm run e2e` (`memed-prescription`, `clinical-records`, `clinical-assets`).
