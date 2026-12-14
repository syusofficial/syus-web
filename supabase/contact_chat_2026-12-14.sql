-- ─────────────────────────────────────────────────────────────────────────────
-- 사이트 안 문의 채팅 — 2026-12-14
--
-- 표 2개 + 사진 보관함 1개를 만든다. 여러 번 실행해도 안전하다(있으면 건너뜀).
--   contact_threads  : 대화방 하나 = 문의 한 건 (회원·비회원 모두)
--   contact_messages : 대화방 안의 메시지 (글 + 사진 최대 3장)
--   contact-files    : 사진 보관함 (비공개, 장당 5MB, jpg·png·webp만)
--
-- 접근 원칙
--   브라우저(anon·authenticated)는 두 표를 직접 읽거나 쓸 수 없다. RLS를 켜고 정책을 하나도 두지 않는다.
--   모든 읽기·쓰기는 사이트 서버(service_role)가 「이 사람이 이 대화의 주인인가」를 확인한 뒤에만 한다.
--   → 비회원 대화 열쇠(access_token)가 브라우저 쪽 조회로 새어 나갈 길이 없다.
--   2026-10-30 이후 새 표는 기본 권한이 자동으로 붙지 않으므로 service_role 권한을 직접 적는다.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1) 대화방
create table if not exists public.contact_threads (
  id                 uuid primary key default gen_random_uuid(),
  access_token       text not null unique check (char_length(access_token) between 24 and 64),
  user_id            uuid references auth.users(id) on delete set null,
  name               text not null check (char_length(name) between 1 and 50),
  email              text not null check (char_length(email) between 3 and 254),
  phone              text check (phone is null or char_length(phone) <= 30),
  category           text not null check (char_length(category) between 1 and 40),
  status             text not null default 'open' check (status in ('open', 'closed')),
  privacy_agreed_at  timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  last_message_at    timestamptz,
  last_sender        text check (last_sender in ('user', 'admin')),
  admin_last_read_at timestamptz,
  user_last_read_at  timestamptz,
  admin_notified_at  timestamptz,
  user_notified_at   timestamptz,
  closed_at          timestamptz,
  photos_purged_at   timestamptz
);

create index if not exists contact_threads_user_idx     on public.contact_threads (user_id);
create index if not exists contact_threads_inbox_idx    on public.contact_threads (status, last_message_at desc);
create index if not exists contact_threads_email_idx    on public.contact_threads (lower(email), created_at desc);
create index if not exists contact_threads_created_idx  on public.contact_threads (created_at);

-- 2) 메시지
--    이모지 차단은 사이트 서버가 먼저 하고, 여기서 한 번 더 막는다(그림 문자 영역·이모지 꾸밈 문자).
create table if not exists public.contact_messages (
  id          bigint generated always as identity primary key,
  thread_id   uuid not null references public.contact_threads(id) on delete cascade,
  sender      text not null check (sender in ('user', 'admin')),
  body        text not null default '' check (char_length(body) <= 2000),
  attachments jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  constraint contact_messages_attachments_shape
    check (jsonb_typeof(attachments) = 'array' and jsonb_array_length(attachments) <= 3),
  constraint contact_messages_not_empty
    check (char_length(body) > 0 or jsonb_array_length(attachments) > 0),
  constraint contact_messages_no_emoji
    check (body !~ '[\U0001F000-\U0001FAFF️‍⃣]')
);

create index if not exists contact_messages_thread_idx on public.contact_messages (thread_id, id);

-- 3) 브라우저 직접 접근 차단 + 서버 권한
alter table public.contact_threads  enable row level security;
alter table public.contact_messages enable row level security;

revoke all on public.contact_threads, public.contact_messages from anon, authenticated;
grant select, insert, update, delete on public.contact_threads, public.contact_messages to service_role;

do $$
begin
  execute format(
    'grant usage, select on sequence %s to service_role',
    pg_get_serial_sequence('public.contact_messages', 'id')
  );
end $$;

-- 4) 사진 보관함 (비공개) — 대화 당사자·관리자에게만 1시간짜리 임시 주소로 보여 준다
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('contact-files', 'contact-files', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 5) 확인 — 아래 세 줄이 모두 나오면 성공
select 'contact_threads'  as 항목, count(*)::text as 값 from public.contact_threads
union all
select 'contact_messages', count(*)::text from public.contact_messages
union all
select 'contact-files 보관함 공개 여부', public::text from storage.buckets where id = 'contact-files';
