# Landing e tela de entrar na marca nova

**Pedido:** Felipe. A tela de entrar no computador deve ser igual ao desenho aprovado, e a landing deve ser refeita, mostrando todas as áreas do sistema.

**Antes:** cartão de login ampliado (copiado da exportação em 1920 px, e não do desenho em 1440 px); landing com visual antigo, foco só em financeiro e provas sociais inventadas.
**Depois:** login proporcional ao desenho; landing com jornada da paciente, áreas, assistente, simulador, preço e dúvidas.

## Mapa de propagação
- Nenhum registro-fonte é lido ou gravado. O simulador calcula só no navegador.
- Preço vem de `src/billing/plans.js` (fonte única).
- `AuthContext`: a chave `surgimetrics_e2e_signed_out` só vale no modo de testes (`VITE_E2E_BYPASS_AUTH`).

## Fidedignidade
- Só entram recursos que existem no código. Assinatura digital e boletos ficaram de fora.
- Pacientes e valores das telas são fictícios, e a página diz isso.
- Não publicar clínicas, números ou depoimentos sem comprovação e autorização.

## Testes
`tests/e2e/public-pages.spec.js`, `npm run test:unit` e `npm run build`.

## Riscos
Entrar, criar conta, recuperar senha e código por e-mail passam pela mesma tela refeita; a lógica de autenticação não mudou.

## Ajuste
A seção de permissões por perfil saiu da landing a pedido do Felipe.

## Íris na seção do assistente (2026-12-25)

Pedido: destacar a Íris na seção do agente de IA, que estava genérica, com ela se mexendo. Só a página pública muda; os dados são fictícios e nada é gravado. Fases: `pick` (vai à pergunta), `think`, `speak`, `point` (aponta o dado) e `cheer` (agendamento confirmado). Abaixo de 980 px ela passeia pela borda da conversa, por falta de coluna livre. Risco: `IrisBird.jsx` repete o traço de `public/assets/iris/explicando.svg`; alterar os dois juntos.
