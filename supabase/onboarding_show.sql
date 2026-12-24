-- Progresso da apresentação da Coruja, por pessoa. Aditivo e repetível.
-- Usa a tabela e as permissões que já existem: cada pessoa lê e grava só a própria linha.
alter table public.workspace_preferences
  add column if not exists onboarding jsonb not null default '{}'::jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'workspace_preferences_onboarding_object') then
    alter table public.workspace_preferences add constraint workspace_preferences_onboarding_object
      check (jsonb_typeof(onboarding) = 'object' and pg_column_size(onboarding) < 4096);
  end if;
end $$;

comment on column public.workspace_preferences.onboarding is
  'Onde a pessoa parou na apresentação (status, cena). O que está configurado na clínica é sempre conferido na origem, nunca gravado aqui.';
