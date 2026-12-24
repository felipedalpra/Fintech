-- Executar somente em banco local descartavel e vazio.
\set ON_ERROR_STOP on
do $$ begin create role anon; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function public.finance_role_can_manage() returns boolean language sql stable as $$ select coalesce(current_setting('test.manage', true), '') = 'on' $$;
create table public.extra_revenues(id uuid primary key, user_id uuid not null, value numeric not null);
create table public.financial_entries(id uuid primary key, user_id uuid, source_type text, source_id uuid);
create table public.financial_installments(id uuid primary key, financial_entry_id uuid);
create table public.bank_reconciliations(id uuid primary key, financial_installment_id uuid, reversed_at timestamptz);
insert into public.extra_revenues values
  ('10000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001', 1000),
  ('10000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 500);
insert into public.financial_entries values ('20000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000001', 'extra_revenue', '10000000-0000-4000-8000-000000000002');
insert into public.financial_installments values ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002');
insert into public.bank_reconciliations values ('40000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000002', null);

\ir ../../supabase/extra_revenue_receipt_match.sql
\ir ../../supabase/extra_revenue_receipt_match.sql

create function pg_temp.fails(command text, expected text) returns void language plpgsql as $$
begin
  execute command;
  raise exception 'deveria falhar: %', command;
exception when others then
  if sqlstate <> expected then raise; end if;
end $$;

do $$ begin assert (select count(*) from public.extra_revenues where receipt_match is null) = 2; end $$;
set test.uid = '90000000-0000-4000-8000-000000000001';
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","sourceId":"50000000-0000-4000-8000-000000000001"}' where value=1000$q$, '42501');
set test.manage = 'on';
update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","sourceId":"50000000-0000-4000-8000-000000000001"}' where value=1000;
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same"}' where value=1000$q$, '23514');
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500$q$, '55000');
update public.bank_reconciliations set reversed_at=now();
update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500;

-- Quem nao e da gestao continua editando outros campos por upsert, mas nao desfaz a decisao.
set test.manage = 'off';
insert into public.extra_revenues(id,user_id,value,receipt_match) select id,user_id,1100,receipt_match from public.extra_revenues where value=1000
on conflict (id) do update set value=excluded.value, receipt_match=excluded.receipt_match;
do $$ begin assert exists (select 1 from public.extra_revenues where value=1100 and receipt_match is not null); end $$;
select pg_temp.fails('update public.extra_revenues set receipt_match=null where value=1100', '42501');
select 'extraRevenueReceiptMatch OK' as resultado;
