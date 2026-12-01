-- Complemento para instalações que já executaram
-- auth_email_login_verification.sql antes deste backfill.
-- Não altera usuários, sessões ou dados existentes; apenas inicializa a tabela
-- de controle para que usuários antigos não sejam confundidos com novos.

insert into public.auth_email_login_state (user_id, first_login_verified_at, last_login_at, updated_at)
select
  u.id,
  coalesce(u.last_sign_in_at, u.created_at),
  u.last_sign_in_at,
  now()
from auth.users u
on conflict (user_id) do nothing;
