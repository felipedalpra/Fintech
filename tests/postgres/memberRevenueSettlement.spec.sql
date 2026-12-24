-- Executar somente em banco local descartavel e vazio.
\set ON_ERROR_STOP on
\ir extraRevenueSurgerySettlement.spec.sql
create table public.clinics(id uuid primary key, owner_id uuid);
create table public.clinic_members(id serial, clinic_id uuid, user_id uuid, role text);
create function public.data_owner_id() returns uuid language sql stable as $$ select '90000000-0000-4000-8000-000000000001'::uuid $$;
insert into public.clinics values ('70000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001'), ('70000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000002');
insert into public.clinic_members(clinic_id, user_id, role) values
  ('70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000001', 'equipe'),
  ('70000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000002', 'equipe'),
  ('70000000-0000-4000-8000-000000000002', '80000000-0000-4000-8000-000000000003', 'equipe');
\ir ../../supabase/member_revenue_settlement.sql
\ir ../../supabase/member_revenue_settlement.sql
do $$ begin assert not exists (select 1 from public.clinic_members where can_settle_revenues); end $$;
-- Liberados: a 1 nesta clinica; a 3 so em outra clinica.
update public.clinic_members set can_settle_revenues=true where user_id in ('80000000-0000-4000-8000-000000000001', '80000000-0000-4000-8000-000000000003');
update public.extra_revenues set archived_at=null, receipt_match=null;
set test.manage = 'off';
\set abate '{"status":"same","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000001"}'

set test.uid = '80000000-0000-4000-8000-000000000001';
update public.extra_revenues set receipt_match=:'abate' where value=500;
update public.extra_revenues set receipt_match=null where value=500;
do $$ begin assert (select receipt_match is null from public.extra_revenues where value=500); end $$;
-- Decidir sobre repetidos segue sendo da gestao, inclusive desfazer a decisao dela.
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500$q$, '42501');
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"different","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500$q$, '42501');
set test.manage = 'on';
update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500;
set test.manage = 'off';
select pg_temp.fails('update public.extra_revenues set receipt_match=null where value=500', '42501');
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500$q$, '42501');
set test.manage = 'on';
update public.extra_revenues set receipt_match='{"status":"different","sourceType":"surgery","sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500;
set test.manage = 'off';
update public.extra_revenues set receipt_match=:'abate' where value=500;
update public.extra_revenues set receipt_match=null where value=500;

do $$ begin
  assert public.financial_source_allowed_for_current_user('surgery', '50000000-0000-4000-8000-000000000001');
  assert not public.financial_source_allowed_for_current_user('surgery', '50000000-0000-4000-8000-000000000002');
  assert public.financial_source_allowed_for_current_user('extra_revenue', '10000000-0000-4000-8000-000000000002');
  assert not public.financial_source_allowed_for_current_user('expense', '10000000-0000-4000-8000-000000000002');
end $$;

set test.uid = '80000000-0000-4000-8000-000000000002';
do $$ begin
  assert public.financial_source_allowed_for_current_user('surgery', '50000000-0000-4000-8000-000000000001');
  assert not public.financial_source_allowed_for_current_user('extra_revenue', '10000000-0000-4000-8000-000000000002');
end $$;
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500$q$, '42501');
set test.uid = '80000000-0000-4000-8000-000000000003';
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500$q$, '42501');
select 'memberRevenueSettlement OK' as resultado;
