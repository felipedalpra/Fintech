-- whatsapp_inbox.sql
-- Caixa de entrada: a lista de conversas vem pronta do banco (uma linha por
-- conversa) em vez de o navegador baixar todas as mensagens da clínica.
-- Também guarda mensagem apagada, editada e respondida.
-- Aditivo e idempotente. Executar depois de whatsapp_rls_performance.sql.

begin;

alter table public.whatsapp_messages
  add column if not exists deleted_at timestamptz,
  add column if not exists edited_at timestamptz,
  add column if not exists quoted_provider_message_id text,
  add column if not exists quoted_text text;

comment on column public.whatsapp_messages.deleted_at is
  'Quando a mensagem foi apagada para todos no WhatsApp. O texto continua guardado; a tela mostra só o aviso.';
comment on column public.whatsapp_messages.edited_at is
  'Quando a mensagem foi editada no WhatsApp. O provider não entrega o texto novo.';

create index if not exists idx_whatsapp_messages_contact_phone
  on public.whatsapp_messages(user_id, contact_phone, created_at desc)
  where contact_phone is not null;

-- Lista de conversas visíveis para quem chama (respeita o RLS), da mais recente
-- para a mais antiga. As chaves são as mesmas de operationalConversationKey no
-- navegador, com uma diferença: quem aparece ora pelo telefone, ora pelo código
-- privado do WhatsApp (LID), fica em uma conversa só.
create or replace function public.whatsapp_inbox(p_limit integer default 60, p_offset integer default 0)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with visible as materialized (
    select m.id, m.whatsapp_number_id, m.phone, m.chat_lid, m.contact_phone, m.direction, m.status, m.created_at,
      m.patient_id, m.contact_id, m.reaction_target_provider_message_id is not null as is_reaction, m.deleted_at,
      nullif(m.chat_name, '') as chat_name, nullif(m.sender_name, '') as sender_name,
      -- Comparação simples de propósito: expressão regular aqui custava 2 s.
      case when m.is_group is true or m.phone like '%-group' or m.phone like '%@g.us' then true
        when length(m.phone) <= 15 or m.phone like '%@lid' then false
        else length(regexp_replace(m.phone, '\D', '', 'g')) > 15 end as grouped
    from public.whatsapp_messages m
  ), lids as (
    select distinct on (whatsapp_number_id, contact_phone) whatsapp_number_id, contact_phone, chat_lid
    from visible
    where not grouped and chat_lid is not null and contact_phone is not null
    order by whatsapp_number_id, contact_phone, created_at desc
  ), keyed as (
    select v.*, coalesce(v.chat_lid, l.chat_lid) as person_lid,
      coalesce(v.whatsapp_number_id::text, 'sem-numero')
        || case when v.grouped then ':grupo:' || v.phone
           else ':contato:' || coalesce(v.chat_lid, l.chat_lid, v.contact_phone, v.phone) end as key
    from visible v
    left join lids l on not v.grouped and v.chat_lid is null
      and l.whatsapp_number_id = v.whatsapp_number_id and l.contact_phone = coalesce(v.contact_phone, v.phone)
  ), conversations as (
    select key,
      max(created_at) as last_at,
      max(created_at) filter (where direction = 'outbound') as last_outbound_at,
      max(person_lid) as person_lid,
      max(coalesce(contact_phone, case when not grouped and phone not like '%@lid' then phone end)) as person_phone,
      (array_agg(id order by created_at desc, id desc))[1] as last_id,
      (array_agg(id order by created_at desc, id desc) filter (where direction = 'inbound'))[1] as last_inbound_id,
      (array_agg(id order by created_at desc, id desc) filter (where chat_name is not null))[1] as named_id,
      (array_agg(id order by created_at desc, id desc) filter (where patient_id is not null))[1] as patient_message_id,
      (array_agg(id order by created_at desc, id desc) filter (where contact_id is not null))[1] as contact_message_id
    from keyed
    group by key
  ), page as (
    select c.*, case when s.marked_unread_at is not null then s.marked_unread_at
      else greatest(s.last_read_at, c.last_outbound_at) end as boundary
    from conversations c
    left join public.whatsapp_conversation_states s on s.conversation_key = c.key
    order by c.last_at desc, c.key
    limit least(greatest(coalesce(p_limit, 60), 1), 500) offset greatest(coalesce(p_offset, 0), 0)
  ), unread as (
    select key, jsonb_agg(jsonb_build_object('id', id, 'created_at', created_at) order by created_at desc) as items
    from (
      select k.key, k.id, k.created_at, row_number() over (partition by k.key order by k.created_at desc) as position
      from keyed k join page p on p.key = k.key
      where k.direction = 'inbound' and k.status <> 'read' and not k.is_reaction and k.deleted_at is null
        and (p.boundary is null or k.created_at > p.boundary)
    ) ranked
    where position <= 100
    group by key
  ), senders as (
    -- Quem escreve em cada grupo. O histórico guardou nomes de participantes como
    -- se fossem o do grupo, então só vale um nome que não seja de ninguém.
    select k.key, k.sender_name, max(k.created_at) filter (where k.direction = 'inbound') as last_at
    from keyed k join page p on p.key = k.key
    where k.grouped and k.sender_name is not null
    group by k.key, k.sender_name
  ), group_names as (
    select distinct on (k.key) k.key, k.chat_name
    from keyed k join page p on p.key = k.key
    where k.grouped and k.chat_name is not null
      and not exists (select 1 from senders s where s.key = k.key and s.sender_name = k.chat_name)
    order by k.key, k.created_at desc
  ), group_members as (
    select key, jsonb_agg(sender_name order by last_at desc) as items from senders where last_at is not null group by key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'key', p.key,
    'chat_lid', case when p.key like '%:contato:%' then p.person_lid end,
    'contact_phone', case when p.key like '%:contato:%' then p.person_phone end,
    'group_name', g.chat_name,
    'members', gm.items,
    'unread', coalesce(u.items, '[]'::jsonb),
    'messages', (
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'phone', m.phone, 'direction', m.direction, 'body', m.body, 'status', m.status, 'created_at', m.created_at,
        'patient_id', m.patient_id, 'contact_id', m.contact_id, 'whatsapp_number_id', m.whatsapp_number_id,
        'provider_message_id', m.provider_message_id, 'client_request_id', m.client_request_id,
        'msg_type', m.msg_type, 'media_url', m.media_url, 'media_mime', m.media_mime,
        'reaction_emoji', m.reaction_emoji, 'reaction_target_provider_message_id', m.reaction_target_provider_message_id,
        'is_group', m.is_group, 'chat_name', m.chat_name, 'chat_photo', m.chat_photo,
        'sender_name', m.sender_name, 'sender_phone', m.sender_phone, 'sender_lid', m.sender_lid, 'sender_photo', m.sender_photo,
        'chat_lid', m.chat_lid, 'contact_phone', m.contact_phone,
        'deleted_at', m.deleted_at, 'edited_at', m.edited_at,
        'quoted_provider_message_id', m.quoted_provider_message_id, 'quoted_text', m.quoted_text,
        'patients', case when pt.id is not null then jsonb_build_object('full_name', pt.full_name) end,
        'crm_contacts', case when ct.id is not null then jsonb_build_object('id', ct.id, 'full_name', ct.full_name, 'phone', ct.phone, 'status', ct.status, 'patient_id', ct.patient_id) end
      ) order by m.created_at desc)
      from public.whatsapp_messages m
      left join public.patients pt on pt.id = m.patient_id
      left join public.crm_contacts ct on ct.id = m.contact_id
      where m.id in (p.last_id, p.last_inbound_id, p.named_id, p.patient_message_id, p.contact_message_id)
    )
  ) order by p.last_at desc, p.key), '[]'::jsonb)
  from page p
  left join unread u on u.key = p.key
  left join group_names g on g.key = p.key
  left join group_members gm on gm.key = p.key;
$$;

revoke all on function public.whatsapp_inbox(integer, integer) from public, anon;
grant execute on function public.whatsapp_inbox(integer, integer) to authenticated;

commit;
