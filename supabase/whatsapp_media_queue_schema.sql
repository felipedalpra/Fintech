-- whatsapp_media_queue_schema.sql
-- Move o download de mídia recebida para uma fila durável e reprocessável.

begin;

alter table public.whatsapp_webhook_events
  drop constraint if exists whatsapp_webhook_events_processing_status_check;

alter table public.whatsapp_webhook_events
  add constraint whatsapp_webhook_events_processing_status_check
  check (processing_status in ('received', 'processed', 'ignored', 'failed', 'media_pending', 'media_processing'));

create index if not exists idx_whatsapp_webhook_media_queue
  on public.whatsapp_webhook_events(received_at)
  where processing_status = 'media_pending';

-- Sem este índice, cada busca da fila lê a tabela inteira e passa do limite de
-- 8 s do banco: a fila para e mensagens recebidas deixam de aparecer.
create index if not exists idx_whatsapp_webhook_event_status
  on public.whatsapp_webhook_events(processing_status, received_at);

commit;
