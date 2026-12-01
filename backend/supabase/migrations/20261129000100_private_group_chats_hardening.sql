-- 20261129000100_private_group_chats_hardening.sql
--
-- Follow-up to 20261129000000_private_group_chats.sql, from the Supabase
-- security advisor. Applied live Nov 29, 2026.

-- Trigger functions are never called directly; keep them off the API.
revoke execute on function public.chat_rooms_before_insert() from public, anon, authenticated;
revoke execute on function public.chat_rooms_before_update() from public, anon, authenticated;
revoke execute on function public.chat_rooms_join_creator() from public, anon, authenticated;
revoke execute on function public.room_members_cap() from public, anon, authenticated;
revoke execute on function public.messages_rate_limit() from public, anon, authenticated;

-- Pin the search path.
alter function public.normalize_invite_code(text) set search_path = public;

-- Members-only helper: not needed by signed-out visitors.
revoke execute on function public.is_room_member(uuid) from anon;
