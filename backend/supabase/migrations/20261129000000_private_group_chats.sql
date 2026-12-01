-- 20261129000000_private_group_chats.sql
--
-- Community chats, part 2: private group chats.
--
-- Builds on the chat rooms from 20260925000000_meals_favorites_community.sql.
-- A private group is a chat_rooms row with is_public = false. It is invisible
-- to anyone who isn't a member (the existing RLS already does that), and the
-- only ways in are:
--   * the group's owner or an admin adds you by username, or
--   * you enter the group's 8-character invite code.
--
-- What this migration adds
--   1. room_members.role (owner | admin | member) and last_read_at (unread counts)
--   2. chat_rooms.invite_code (private groups only) and max_members (default 50)
--   3. Column-level grants so clients can't set roles, codes, caps or flags
--   4. Guards: private stays private, member cap, message rate limit
--   5. Moderation: owners/admins remove members and delete messages; anyone
--      in a room can report a message (message_reports)
--   6. RPCs: invite_to_room, join_room_by_code, regenerate_invite_code,
--      remove_room_member, set_member_role, leave_room, mark_room_read,
--      search_profiles, and a richer list_rooms
--
-- Safe to re-run. Nothing here deletes existing rooms, members or messages.

-- =====================================================================
-- 1. COLUMNS
-- =====================================================================

alter table public.chat_rooms
  add column if not exists invite_code text,
  add column if not exists max_members int not null default 50;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'chat_rooms_invite_code_key') then
    alter table public.chat_rooms add constraint chat_rooms_invite_code_key unique (invite_code);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chat_rooms_max_members_check') then
    alter table public.chat_rooms add constraint chat_rooms_max_members_check check (max_members between 2 and 500);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'chat_rooms_invite_code_format') then
    alter table public.chat_rooms add constraint chat_rooms_invite_code_format
      check (invite_code is null or invite_code ~ '^[A-HJKMNP-Z2-9]{8}$');
  end if;
end $$;

alter table public.room_members
  add column if not exists role text not null default 'member',
  add column if not exists last_read_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'room_members_role_check') then
    alter table public.room_members add constraint room_members_role_check check (role in ('owner', 'admin', 'member'));
  end if;
end $$;

-- Existing room creators become owners of their rooms.
update public.room_members m
set role = 'owner'
from public.chat_rooms r
where r.id = m.room_id and r.created_by = m.user_id and m.role = 'member';

create index if not exists messages_user_time_idx on public.messages (user_id, created_at desc);

-- =====================================================================
-- 2. HELPERS
-- =====================================================================

-- 8 characters from an alphabet without look-alikes (no 0/O, 1/I/L).
-- 32 symbols x 8 positions = about 10^12 codes; the bytes come from
-- gen_random_uuid(), which uses the server's secure random source.
create or replace function public.gen_invite_code()
returns text language plpgsql volatile set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  b bytea;
  code text;
  pos int[] := array[0, 1, 2, 3, 4, 5, 10, 11];   -- the fully random bytes of a v4 uuid
  i int;
begin
  loop
    b := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
    code := '';
    foreach i in array pos loop
      code := code || substr(alphabet, 1 + (get_byte(b, i) % length(alphabet)), 1);
    end loop;
    exit when not exists (select 1 from public.chat_rooms where invite_code = code);
  end loop;
  return code;
end
$$;

-- The caller's role in a room, or null if not a member. Security definer so
-- policies can use it without recursing into room_members' own RLS.
create or replace function public.room_role(p_room uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.room_members where room_id = p_room and user_id = auth.uid()
$$;

create or replace function public.is_room_admin(p_room uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.room_role(p_room) in ('owner', 'admin'), false)
$$;

-- "ab-cd 23ef" -> "ABCD23EF"
create or replace function public.normalize_invite_code(p_code text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'))
$$;

-- =====================================================================
-- 3. WHAT CLIENTS MAY WRITE DIRECTLY
-- Everything else (roles, codes, caps, ownership) only changes through the
-- functions below.
-- =====================================================================

revoke insert, update on public.chat_rooms from anon, authenticated;
grant insert (name, description, emoji, meal_type, is_public, created_by) on public.chat_rooms to authenticated;
grant update (name, description, emoji) on public.chat_rooms to authenticated;

revoke insert, update on public.room_members from anon, authenticated;
grant insert (room_id, user_id) on public.room_members to authenticated;

revoke insert, update, delete on public.messages from anon;
revoke update on public.messages from authenticated;

-- The creator can always see their room. Needed so `insert ... returning`
-- works for a private group: the creator only becomes a member in an
-- after-insert trigger, which runs after the RETURNING visibility check.
drop policy if exists "see public rooms and rooms you're in" on public.chat_rooms;
create policy "see public rooms and rooms you're in" on public.chat_rooms
  for select to authenticated
  using (is_public or created_by = (select auth.uid()) or public.is_room_member(id));

-- Owners and admins edit a group's name, emoji and description.
drop policy if exists "creators edit their rooms" on public.chat_rooms;
drop policy if exists "owners and admins edit their rooms" on public.chat_rooms;
create policy "owners and admins edit their rooms" on public.chat_rooms
  for update to authenticated
  using (public.is_room_admin(id) and not is_default)
  with check (not is_default);

-- Owners and admins can delete any message in their private group.
drop policy if exists "group admins delete messages" on public.messages;
create policy "group admins delete messages" on public.messages
  for delete to authenticated
  using (public.is_room_admin(room_id)
         and exists (select 1 from public.chat_rooms r where r.id = room_id and not r.is_public));

-- =====================================================================
-- 4. GUARDS
-- =====================================================================

-- New private groups get an invite code; public rooms never have one.
create or replace function public.chat_rooms_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.is_public then
    new.invite_code := null;
  elsif new.invite_code is null then
    new.invite_code := public.gen_invite_code();
  end if;
  return new;
end
$$;
drop trigger if exists chat_rooms_before_insert on public.chat_rooms;
create trigger chat_rooms_before_insert
  before insert on public.chat_rooms
  for each row execute function public.chat_rooms_before_insert();

-- A private group stays private (and a public room stays public), so a
-- conversation people had in private can never become visible to everyone.
create or replace function public.chat_rooms_before_update()
returns trigger language plpgsql set search_path = public as $$
begin
  new.is_public := old.is_public;
  new.is_default := old.is_default;
  return new;
end
$$;
drop trigger if exists chat_rooms_before_update on public.chat_rooms;
create trigger chat_rooms_before_update
  before update on public.chat_rooms
  for each row execute function public.chat_rooms_before_update();

-- The creator joins as owner.
create or replace function public.chat_rooms_join_creator()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is not null then
    insert into public.room_members (room_id, user_id, role)
    values (new.id, new.created_by, 'owner')
    on conflict (room_id, user_id) do update set role = 'owner';
  end if;
  return null;
end
$$;

-- Private groups have a member cap (max_members, default 50).
create or replace function public.room_members_cap()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  select is_public, max_members into r from public.chat_rooms where id = new.room_id for update;
  if r is not null and not r.is_public
     and (select count(*) from public.room_members where room_id = new.room_id) >= r.max_members then
    raise exception 'This group is full (% people max).', r.max_members using errcode = 'P0001';
  end if;
  return new;
end
$$;
drop trigger if exists room_members_cap on public.room_members;
create trigger room_members_cap
  before insert on public.room_members
  for each row execute function public.room_members_cap();

-- Spam guard: at most 20 messages a minute per person.
create or replace function public.messages_rate_limit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.messages
      where user_id = new.user_id and created_at > now() - interval '1 minute') >= 20 then
    raise exception 'You''re sending messages too fast. Wait a moment and try again.' using errcode = 'P0001';
  end if;
  return new;
end
$$;
drop trigger if exists messages_rate_limit on public.messages;
create trigger messages_rate_limit
  before insert on public.messages
  for each row execute function public.messages_rate_limit();

-- =====================================================================
-- 5. REPORTS
-- =====================================================================

create table if not exists public.message_reports (
  id          bigint generated always as identity primary key,
  message_id  bigint not null references public.messages (id) on delete cascade,
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  reason      text not null check (reason in ('spam', 'harassment', 'unsafe_food', 'inappropriate', 'other')),
  details     text check (char_length(details) <= 500),
  created_at  timestamptz not null default now(),
  unique (message_id, reporter_id)
);
alter table public.message_reports enable row level security;
revoke all on public.message_reports from anon;

drop policy if exists "members report messages they can see" on public.message_reports;
create policy "members report messages they can see" on public.message_reports
  for insert to authenticated
  with check (reporter_id = (select auth.uid())
              and exists (select 1 from public.messages m
                          where m.id = message_id and public.is_room_member(m.room_id)
                            and m.user_id <> (select auth.uid())));
drop policy if exists "see your own reports" on public.message_reports;
create policy "see your own reports" on public.message_reports
  for select to authenticated using (reporter_id = (select auth.uid()));

-- =====================================================================
-- 6. FUNCTIONS THE APP CALLS
-- =====================================================================

-- Add someone to a private group by their id (found with search_profiles).
create or replace function public.invite_to_room(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  if not exists (select 1 from public.chat_rooms where id = p_room and not is_public) then
    raise exception 'That group doesn''t exist.';
  end if;
  if not public.is_room_admin(p_room) then
    raise exception 'Only the group''s owner or admins can add people.';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'We couldn''t find that person.';
  end if;
  insert into public.room_members (room_id, user_id, role) values (p_room, p_user, 'member')
  on conflict (room_id, user_id) do nothing;
end
$$;

-- Join a private group with its invite code. Returns the room id.
create or replace function public.join_room_by_code(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_room uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select id into v_room from public.chat_rooms
  where invite_code = public.normalize_invite_code(p_code) and not is_public;
  if v_room is null then
    raise exception 'That code doesn''t match a group. Check it and try again.';
  end if;
  insert into public.room_members (room_id, user_id, role) values (v_room, auth.uid(), 'member')
  on conflict (room_id, user_id) do nothing;
  return v_room;
end
$$;

-- New invite code; the old one stops working at once.
create or replace function public.regenerate_invite_code(p_room uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_code text;
begin
  if not public.is_room_admin(p_room)
     or not exists (select 1 from public.chat_rooms where id = p_room and not is_public) then
    raise exception 'Only the group''s owner or admins can change the code.';
  end if;
  v_code := public.gen_invite_code();
  update public.chat_rooms set invite_code = v_code where id = p_room;
  return v_code;
end
$$;

-- Owners remove anyone but themselves; admins remove members (not admins).
create or replace function public.remove_room_member(p_room uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_me text := public.room_role(p_room);
  v_them text;
begin
  select role into v_them from public.room_members where room_id = p_room and user_id = p_user;
  if v_them is null then return; end if;
  if p_user = auth.uid() then raise exception 'Use Leave group to leave.'; end if;
  if v_me = 'owner' or (v_me = 'admin' and v_them = 'member') then
    delete from public.room_members where room_id = p_room and user_id = p_user;
  else
    raise exception 'You can''t remove this person.';
  end if;
end
$$;

-- Owner makes a member an admin, or back to a member.
create or replace function public.set_member_role(p_room uuid, p_user uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_role not in ('admin', 'member') then raise exception 'Unknown role.'; end if;
  if public.room_role(p_room) is distinct from 'owner' then
    raise exception 'Only the group''s owner can change roles.';
  end if;
  if p_user = auth.uid() then raise exception 'You''re the owner.'; end if;
  update public.room_members set role = p_role where room_id = p_room and user_id = p_user;
end
$$;

-- Leave a room. If the owner leaves, the longest-serving admin (or else the
-- longest-standing member) takes over. A private group with nobody left is
-- deleted along with its messages.
create or replace function public.leave_room(p_room uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_role text := public.room_role(p_room);
  v_next uuid;
  v_public boolean;
begin
  if v_role is null then return; end if;
  delete from public.room_members where room_id = p_room and user_id = auth.uid();
  select is_public into v_public from public.chat_rooms where id = p_room;

  if v_role = 'owner' then
    select user_id into v_next from public.room_members
    where room_id = p_room
    order by (role = 'admin') desc, joined_at
    limit 1;
    if v_next is not null then
      update public.room_members set role = 'owner' where room_id = p_room and user_id = v_next;
      update public.chat_rooms set created_by = v_next where id = p_room;
    end if;
  end if;

  if not v_public and not exists (select 1 from public.room_members where room_id = p_room) then
    delete from public.chat_rooms where id = p_room;
  end if;
end
$$;

-- Everything up to now is read (clears the unread badge).
create or replace function public.mark_room_read(p_room uuid)
returns void language sql security definer set search_path = public as $$
  update public.room_members set last_read_at = now() where room_id = p_room and user_id = auth.uid()
$$;

-- People to add, by username prefix. Never returns the caller.
create or replace function public.search_profiles(p_query text, p_room uuid default null)
returns table (id uuid, username text, avatar_emoji text, avatar_url text, already_member boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.username, p.avatar_emoji, p.avatar_url,
         (p_room is not null and exists (select 1 from public.room_members m where m.room_id = p_room and m.user_id = p.id))
  from public.profiles p
  where auth.uid() is not null
    and char_length(trim(coalesce(p_query, ''))) >= 2
    and p.id <> auth.uid()
    and p.username ilike replace(replace(replace(trim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
  order by p.username
  limit 20
$$;

-- Room list: public rooms plus the private groups you're in (RLS filters),
-- with your role, unread count and a one-line preview of the last message.
-- Invite codes are only returned to the group's owner and admins.
drop function if exists public.list_rooms();
create or replace function public.list_rooms()
returns table (
  id uuid, name text, description text, emoji text, meal_type text, is_default boolean,
  member_count int, joined boolean, last_message_at timestamptz,
  is_public boolean, role text, unread_count int, last_message_preview text, invite_code text,
  max_members int
)
language sql stable set search_path = public as $$
  select r.id, r.name, r.description, r.emoji, r.meal_type, r.is_default,
         (select count(*)::int from public.room_members m where m.room_id = r.id),
         me.role is not null,
         last.created_at,
         r.is_public,
         me.role,
         case when me.role is null then 0 else
           (select count(*)::int from (
              select 1 from public.messages x
              where x.room_id = r.id and x.created_at > me.last_read_at and x.user_id <> auth.uid()
              limit 100) u)
         end,
         case when me.role is null then null
              when last.id is null then null
              when char_length(trim(last.body)) > 0 then left(trim(last.body), 80)
              else '📎 Shared a recipe' end,
         case when me.role in ('owner', 'admin') then r.invite_code end,
         r.max_members
  from public.chat_rooms r
  left join public.room_members me on me.room_id = r.id and me.user_id = auth.uid()
  left join lateral (
    select msg.id, msg.body, msg.created_at from public.messages msg
    where msg.room_id = r.id order by msg.created_at desc limit 1
  ) last on true
  order by r.is_default desc, last.created_at desc nulls last, r.created_at
$$;

-- Who can call what.
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.invite_to_room(uuid, uuid)', 'public.join_room_by_code(text)',
    'public.regenerate_invite_code(uuid)', 'public.remove_room_member(uuid, uuid)',
    'public.set_member_role(uuid, uuid, text)', 'public.leave_room(uuid)',
    'public.mark_room_read(uuid)', 'public.search_profiles(text, uuid)', 'public.list_rooms()',
    'public.room_role(uuid)', 'public.is_room_admin(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  revoke execute on function public.gen_invite_code() from public, anon, authenticated;
end $$;

-- Existing private rooms (if any were made before this) get a code.
update public.chat_rooms set invite_code = public.gen_invite_code()
where not is_public and invite_code is null;
