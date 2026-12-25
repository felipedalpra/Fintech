-- whatsapp_history_backfill.sql
-- Corrige o histórico já gravado usando os avisos do WhatsApp guardados por 90
-- dias em whatsapp_webhook_events. Executar uma vez, depois de publicar o código
-- que acompanha whatsapp_inbox.sql. Repetir não causa efeito novo.
--   1. marca as mensagens que foram apagadas ou editadas no celular;
--   2. liga cada resposta à mensagem que ela cita;
--   3. devolve à fila o que foi descartado e hoje é lido (localização, modelos,
--      contatos, fotos de álbum…) e o que ficou parado sem ser gravado.
-- Não apaga nada e não muda o texto de nenhuma mensagem.

begin;

-- Sem isto o Postgres subestima os avisos e compara linha a linha (passa de 2 min).
set local enable_nestloop = off;

update public.whatsapp_messages m set deleted_at = e.received_at
from (
  select whatsapp_number_id, coalesce(payload->'data'->'key'->>'id', payload->'data'->>'id') as provider_id, min(received_at) as received_at
  from public.whatsapp_webhook_events
  where event_type = 'messages.delete' and jsonb_typeof(payload->'data') = 'object'
  group by 1, 2
) e
where m.whatsapp_number_id = e.whatsapp_number_id and m.provider_message_id = e.provider_id and m.deleted_at is null;

update public.whatsapp_messages m set edited_at = e.received_at
from (
  select whatsapp_number_id, payload->'data'->'message'->'secretEncryptedMessage'->'targetMessageKey'->>'id' as provider_id, max(received_at) as received_at
  from public.whatsapp_webhook_events
  where event_type = 'messages.upsert' and payload->'data'->'message'->'secretEncryptedMessage'->>'secretEncType' = '2'
  group by 1, 2
) e
where m.whatsapp_number_id = e.whatsapp_number_id and m.provider_message_id = e.provider_id and m.edited_at is null;

update public.whatsapp_messages m set quoted_provider_message_id = e.quoted_id, quoted_text = left(e.quoted_text, 500)
from (
  select distinct on (whatsapp_number_id, payload->'data'->'key'->>'id')
    whatsapp_number_id, payload->'data'->'key'->>'id' as provider_id, payload->'data'->'contextInfo'->>'stanzaId' as quoted_id,
    coalesce(
      nullif(q.message->>'conversation', ''), nullif(q.message->'extendedTextMessage'->>'text', ''),
      case when q.message ? 'imageMessage' then coalesce(nullif(q.message->'imageMessage'->>'caption', ''), '[Imagem]')
        when q.message ? 'audioMessage' then '[Áudio]'
        when q.message ? 'videoMessage' then coalesce(nullif(q.message->'videoMessage'->>'caption', ''), '[Vídeo]')
        when q.message ? 'documentMessage' then coalesce(nullif(q.message->'documentMessage'->>'caption', ''), nullif(q.message->'documentMessage'->>'fileName', ''), '[Documento]')
        when q.message ? 'stickerMessage' then '[Figurinha]' end) as quoted_text
  from public.whatsapp_webhook_events
  cross join lateral (select payload->'data'->'contextInfo'->'quotedMessage' as message) q
  where event_type in ('messages.upsert', 'send.message') and payload->'data'->'contextInfo'->>'stanzaId' is not null
) e
where m.whatsapp_number_id = e.whatsapp_number_id and m.provider_message_id = e.provider_id and m.quoted_provider_message_id is null;

update public.whatsapp_webhook_events e set processing_status = 'received', error_message = null, processed_at = null, attempts = 1
where e.event_type in ('messages.upsert', 'send.message')
  and (
    e.processing_status in ('received', 'media_processing', 'failed')
    or (e.processing_status in ('ignored', 'processed') and jsonb_typeof(e.payload->'data'->'message') = 'object'
      and e.payload->'data'->'message' ?| array['locationMessage','liveLocationMessage','templateMessage','interactiveMessage','buttonsMessage','listMessage',
        'contactsArrayMessage','groupInviteMessage','associatedChildMessage','ptvMessage','lottieStickerMessage','pollCreationMessage','pollCreationMessageV2','pollCreationMessageV3'])
  )
  and e.received_at < now() - interval '10 minutes'
  and not exists (
    select 1 from public.whatsapp_messages m
    where m.whatsapp_number_id = e.whatsapp_number_id and m.provider_message_id = e.payload->'data'->'key'->>'id'
      and (m.msg_type = 'text' or m.media_url is not null)
  );

commit;
