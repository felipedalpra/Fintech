-- Frequências múltiplas para lembretes de consulta/cirurgia.
-- Executar depois de whatsapp_automations_schema.sql.

alter table public.whatsapp_automations
  add column if not exists reminder_offsets_minutes integer[] not null default array[1440];

alter table public.whatsapp_automations
  drop constraint if exists whatsapp_automations_reminder_offsets_check;
alter table public.whatsapp_automations
  add constraint whatsapp_automations_reminder_offsets_check
  check (cardinality(reminder_offsets_minutes) between 1 and 8 and reminder_offsets_minutes <@ array[60,120,180,360,720,1440,2880,10080]);

update public.whatsapp_automations
set reminder_offsets_minutes = case
  when reminder_offset_minutes = any(array[60,120,180,360,720,1440,2880,10080]) then array[reminder_offset_minutes]
  else array[1440]
end
where reminder_offsets_minutes = array[1440]
  and reminder_offset_minutes is not null
  and reminder_offset_minutes <> 1440;

alter table public.whatsapp_automation_log
  add column if not exists trigger_offset_minutes integer not null default 0;

drop index if exists public.idx_wa_automation_log_dedup;
create unique index if not exists idx_wa_automation_log_dedup
  on public.whatsapp_automation_log(user_id, automation_type, ref_id, target_date, trigger_offset_minutes);
