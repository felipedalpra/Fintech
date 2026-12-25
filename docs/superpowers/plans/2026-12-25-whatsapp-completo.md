# WhatsApp completo: rapidez, dados certos e uso como no aplicativo

**Pedido:** otimizar todo o WhatsApp, corrigir erros, lentidões e dados errados, e deixar o uso igual ao do aplicativo, no computador e no celular.

**Branch:** `feat/whatsapp-rapido`

## Atual → desejado

| Atual | Desejado |
|---|---|
| A lista esperava baixar milhares de mensagens | O banco entrega a lista pronta; a conversa é baixada ao abrir |
| 294 mensagens recebidas nunca foram gravadas nos dois números ativos: a fila travava nos eventos mais antigos | A fila tem limite de tentativas, não trava e recupera o que ficou para trás |
| Localização, modelo, enquete, contatos e fotos de álbum eram descartados | São gravados e aparecem na conversa |
| Mensagem apagada ou editada no celular não mudava aqui | Aparece como apagada ou "Editada no celular" |
| A primeira conversa abria sozinha e era marcada como lida | Nada é marcado como lido sem a pessoa abrir |
| A mesma pessoa podia ter duas conversas | Código privado e telefone do mesmo contato formam uma conversa |
| A ficha mostrava só as 1.000 mensagens mais antigas | Começa pelas mais novas e inclui as anteriores ao vínculo |
| Gravar áudio era bloqueado por um cabeçalho do site | Liberado só para o próprio site |
| Sem responder citando, reagir, buscar mensagem ou marcar como não lida | Disponíveis |

## Mapa de propagação

| Mudança | Onde aparece |
|---|---|
| Mensagem gravada ou recuperada | Lista, conversa, ficha do paciente, "Meu dia", histórico de envios |
| Apagada ou editada | Prévia da lista, conversa, ficha, contagem de não lidas |
| Leitura e "não lida" | Lista e "Meu dia", pela mesma função `whatsapp_inbox` |
| Reação | Só na mensagem original; não conta como não lida nem como envio |
| Financeiro, prontuário e funil | Não são alterados. Mensagem recuperada com mais de 24 h não gera sugestão de etapa |

## Fidedignidade

- [x] A contagem de não lidas tem uma única fonte: `whatsapp_inbox`.
- [x] A lista do banco foi comparada com a regra anterior em dados fictícios: 269 conversas e 24 grupos, sem divergência.
- [x] Nada é apagado: a mensagem apagada mantém o texto guardado e mostra só o aviso.
- [x] Recuperar é repetível: o código da mensagem é único e a data é a original.
- [x] A função respeita as permissões por número (RLS, `security invoker`).
- [x] A mensagem citada precisa ser da mesma conversa, conferido no servidor.

## Ordem de publicação

1. `supabase/whatsapp_inbox.sql` (só acrescenta colunas, índice e função).
2. Publicar o código.
3. `supabase/whatsapp_history_backfill.sql`; a fila grava as mensagens recuperadas.
4. Com a fila vazia, repetir o passo 3 para marcar as recuperadas que tinham sido apagadas ou editadas.

## Testes

`npm run test:unit`, `npm run build` e `npm run e2e` completo. Cobertura nova: `whatsappInboxData`, `whatsappQueueRecovery` e os cinco arquivos `whatsapp-*` de tela.

## Riscos de regressão

- Mensagem fora de ordem ao carregar enquanto chega outra: coberto em `whatsappInboxData`.
- Envio duplicado ao tentar de novo: o código do envio não muda entre tentativas.
- Código publicado antes do SQL: a tela mostra as mensagens recentes, sem as novidades.

## Fora do escopo

Apagar para todos, enviar confirmação de leitura ao paciente e mostrar o texto novo de mensagens editadas (o WhatsApp não o entrega).
