# WhatsApp: novo desenho da caixa de entrada

**Pedido:** a tela do WhatsApp não era intuitiva, tinha fonte ruim e estava fora da marca; refazer todo o visual no computador e no celular (Zentri Tech, 25/12/2026).

**Antes:** filtros, situação dos números e ações sempre abertos, etiquetas coloridas em cada linha, letras pequenas; no celular a tela abria direto numa conversa.

**Agora:** lista com nome, última mensagem e uma linha de contexto. Filtros e números ficam recolhidos. No celular começa pela lista e a conversa ocupa a tela toda.

## Mapa de propagação
- Nenhuma tabela, rota de envio ou permissão mudou. A consulta de mensagens passou a trazer `provider_message_id`, que liga a reação à mensagem.
- Leitura e presença só são registradas com a conversa visível. No celular, a lista não marca nada como lido.
- `SuggestionBox` (CRM) é compartilhado e não mudou.
- Fora desta entrega: aba WhatsApp da ficha do paciente, conexões em Configurações e Esteiras.

## Fidedignidade
- [x] A resposta sai pelo número da própria conversa; se ele estiver desconectado, não há campo de resposta.
- [x] Mensagem que falhou continua marcada e só é reenviada por ação da pessoa.
- [x] Oportunidade e paciente só são criados depois da confirmação na janela.
- [x] Monitorar por responsável e reconectar continuam só com administradores.

## Testes
`whatsappInboxFormat` (unidade); `whatsapp-inbox`, `whatsapp-media`, `whatsapp-monitoring` (tela).
