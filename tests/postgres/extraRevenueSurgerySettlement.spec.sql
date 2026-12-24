-- Executar somente em banco local descartavel e vazio.
\set ON_ERROR_STOP on
\ir extraRevenueReceiptMatch.spec.sql
alter table public.extra_revenues add column archived_at timestamptz;
alter table public.financial_entries add column source_component text default 'revenue';
create table public.surgeries(id uuid primary key, user_id uuid);
create table public.billing_charges(id uuid primary key, financial_installment_id uuid, status text);
insert into public.surgeries values ('50000000-0000-4000-8000-000000000001', '90000000-0000-4000-8000-000000000001'), ('50000000-0000-4000-8000-000000000002', '90000000-0000-4000-8000-000000000002');
insert into public.financial_entries values ('20000000-0000-4000-8000-000000000005', '90000000-0000-4000-8000-000000000001', 'surgery', '50000000-0000-4000-8000-000000000001', 'revenue');
insert into public.financial_installments values ('30000000-0000-4000-8000-000000000005', '20000000-0000-4000-8000-000000000005');
\ir ../../supabase/extra_revenue_surgery_settlement.sql
\ir ../../supabase/extra_revenue_surgery_settlement.sql
set test.manage = 'on';
update public.extra_revenues set receipt_match = null;
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000002"}' where value=500$q$, '42501');
insert into public.billing_charges values ('60000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000005', 'pending');
select pg_temp.fails($q$update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500$q$, '55000');
update public.billing_charges set status='canceled';
update public.extra_revenues set receipt_match='{"status":"same","sourceType":"surgery","createdReceipt":true,"sourceId":"50000000-0000-4000-8000-000000000001"}' where value=500;
select pg_temp.fails('update public.extra_revenues set archived_at=now() where value=500', '55000');
update public.extra_revenues set receipt_match=null where value=500;
update public.extra_revenues set archived_at=now() where value=500;
select 'extraRevenueSurgerySettlement OK' as resultado;
