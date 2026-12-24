# Apresentação guiada pela Coruja

**Pedido (Felipe):** no primeiro login, guiar o dono por tudo o que precisa configurar e depois por todas as funções da plataforma, com a Coruja Analítica como apresentadora de show. Pode pular.

**Antes:** cartão simples “Primeiros passos” e um assistente antigo que nunca aparecia.
**Depois:** show em dois atos, com progresso guardado por pessoa.

## Regras
- **Primeiro ato (dono e administradores):** dados do médico e da clínica (só o dono), WhatsApp, Google Agenda, procedimentos, equipe, Memed e lançamentos (os dois últimos opcionais). “Fazer agora” libera a tela e a Coruja espera no canto; “Deixar para depois” segue.
- **Segundo ato (todos):** passa só pelas telas que o perfil abre.
- “Pronto” vem sempre da conferência no sistema, nunca de um clique. Sem conseguir conferir, não vira cobrança.
- Conta criada a partir de `SHOW_AUTO_FROM` vê o show ao entrar. As anteriores recebem só um convite em Hoje.
- Fechar ou sair para o Google guarda o lugar. Pular ou terminar encerra; o que falta fica em Hoje. Dá para rever em Configurações.
- Falas escritas por nós, sem IA. “Perguntar à Coruja” abre o chat que já existe, para quem tem acesso a ele.
- Se não der para ler o progresso, o show não abre sozinho.

## Mapa de propagação
| Muda | Efeito |
|---|---|
| Progresso da pessoa | só `workspace_preferences.onboarding` |
| Perfil, WhatsApp, agenda, procedimento, equipe, Memed, lançamento | continuam sendo gravados pelas telas de sempre; o show só consulta |
| Totais, DRE, fluxo, metas, paciente, prontuário | nenhuma mudança |

## Fidedignidade
- [x] Nada de “configurado” salvo em paralelo
- [x] Cada pessoa lê e grava só o próprio progresso (teste no Postgres)
- [x] Perfil sem financeiro não ouve falar do financeiro (teste)

## Publicação
1. Aplicar `supabase/onboarding_show.sql` (aditiva e repetível).
2. Publicar o site. Sem a migração, o progresso fica só no navegador e o show não abre sozinho.

Testes: `tests/unit/onboardingShow.spec.js`, `tests/postgres/onboardingShow.spec.sql`, `tests/e2e/onboarding-show.spec.js`.
