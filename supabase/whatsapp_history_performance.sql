-- Índices para a janela inicial e a paginação do histórico do WhatsApp.
-- Executar no Supabase SQL Editor em produção.

create index if not exists idx_whatsapp_messages_scope_created
  on public.whatsapp_messages(user_id, whatsapp_number_id, created_at desc);

create index if not exists idx_whatsapp_messages_owner_created
  on public.whatsapp_messages(user_id, created_at desc);
