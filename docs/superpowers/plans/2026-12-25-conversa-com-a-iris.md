# Conversa com a Íris: novo desenho

**Pedido:** a interface do assistente estava feia, pouco funcional, com fontes ruins, longe da marca e sem clareza sobre o que mexer (Zentri Tech, 25/12/2026).

**Antes:** janela com coluna fixa de histórico, auditoria e perguntas competindo com a conversa, letras de 9 a 12 px e pesos que a fonte não tem.

**Agora:** a conversa ocupa o painel. O começo separa “Pergunte” (envia na hora) de “Peça para eu fazer” (só preenche a caixa). Histórico e “O que a Íris fez” ficam em “Conversas”.

## Mapa de propagação
- Só apresentação: nenhuma regra, tabela, permissão ou rota mudou. `action.details` e o token de confirmação seguem iguais para a API.
- Quem vê o assistente continua definido em `FinanceWorkspace.jsx`.
- Apresentação guiada: `surgimetrics:open-copilot` abre e `surgimetrics:close-copilot` fecha ao voltar para o show.
- Depois de confirmar, `onAgendaChanged` recarrega os dados, como antes.

## Fidedignidade
- [x] Nada é gravado sem “Confirmar ação”.
- [x] O cartão identifica o registro pelo ID exato; sem achar, avisa em vez de mostrar outro.
- [x] Duração, parcela e porcentagem não aparecem como dinheiro.
- [x] Resposta sem IA continua marcada como limitada.

## Testes
`irisActionSummary` (unidade); `ai-agenda-actions`, `ai-visualizations`, `role-access`, `onboarding-show` (tela).

## Entender linguagem livre (25/12/2026)
**Causa:** `classifyAssistantRequest` exigia uma palavra da plataforma; “verifique” recebia a recusa pronta sem chegar à IA.
**Agora:** só programação é barrada antes. O modelo decide o resto lendo o histórico. Um “sim” digitado nunca grava: prepara de novo e pede o botão.
**Teste:** `irisConversationFlow` (rota inteira, com a IA simulada).
