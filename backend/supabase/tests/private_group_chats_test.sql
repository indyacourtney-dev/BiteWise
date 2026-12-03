-- backend/supabase/tests/private_group_chats_test.sql
--
-- Two/three-user security test for private group chats (NFR-5).
-- Acts as three real accounts (A, B, C) and checks that:
--   * a private group is invisible to non-members (rows, list, messages)
--   * nobody can join, post, invite, change the code, make it public or
--     promote themselves without the right role
--   * joining by invite code works however the code is typed
--   * removed members lose access at once; ownership passes on; an empty
--     group is deleted; the rate limit stops floods
--
-- It ALWAYS rolls back: the last line raises an exception carrying the
-- results, so nothing is written. Run it in the Supabase SQL editor (or psql)
-- after applying 20261129000000_private_group_chats.sql:
--
--   begin;  <paste this file>
--
-- Every line should read as expected; any line starting with FAIL is a bug.

do $t$
declare
  a uuid; b uuid; c uuid; room uuid; code text; n int; r text; out text[] := '{}';
  mid bigint;
begin
  -- Three different accounts (ordered by id so they're always distinct).
  select id into a from profiles order by id limit 1;
  select id into b from profiles order by id offset 1 limit 1;
  select id into c from profiles order by id offset 2 limit 1;
  if c is null then raise exception 'Needs at least 3 profiles'; end if;

  -- A creates a private group
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into chat_rooms (name, emoji, is_public, created_by) values ('Test group', '🔒', false, a) returning id, invite_code into room, code;
  out := out || format('1 create: code=%s owner_role=%s', code, room_role(room));

  -- B can't see it, can't read, can't join directly, can't post
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from chat_rooms where id = room; out := out || format('2 B sees room rows=%s (want 0)', n);
  select count(*) into n from list_rooms() where id = room; out := out || format('3 B list_rooms rows=%s (want 0)', n);
  begin insert into room_members (room_id, user_id) values (room, b); out := out || text 'FAIL 4 B joined directly';
  exception when others then out := out || ('4 B direct join blocked: ' || sqlerrm); end;
  begin insert into messages (room_id, body) values (room, 'hi'); out := out || text 'FAIL 5 B posted';
  exception when others then out := out || ('5 B post blocked: ' || sqlerrm); end;
  begin perform invite_to_room(room, b); out := out || text 'FAIL 6 B self-invited';
  exception when others then out := out || ('6 B self-invite blocked: ' || sqlerrm); end;

  -- A adds B
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform invite_to_room(room, b); out := out || text '7 A invited B';
  insert into messages (room_id, body) values (room, 'welcome') returning id into mid;

  -- B now sees it, posts, but gets no code and can't manage
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select format('8 B list: role=%s code=%s unread=%s preview=%s', role, coalesce(invite_code,'(hidden)'), unread_count, last_message_preview) into r from list_rooms() where id = room; out := out || r;
  insert into messages (room_id, body) values (room, 'thanks!');
  begin perform regenerate_invite_code(room); out := out || text 'FAIL 9 B regenerated';
  exception when others then out := out || ('9 B regenerate blocked: ' || sqlerrm); end;
  begin perform invite_to_room(room, c); out := out || text 'FAIL 10 B invited C';
  exception when others then out := out || ('10 B invite blocked: ' || sqlerrm); end;
  begin update chat_rooms set is_public = true where id = room; out := out || text 'FAIL 11 B made public';
  exception when others then out := out || ('11 make public blocked: ' || sqlerrm); end;
  begin update room_members set role = 'owner' where room_id = room and user_id = b; out := out || text 'FAIL 12 B promoted self';
  exception when others then out := out || ('12 self-promote blocked: ' || sqlerrm); end;
  begin insert into message_reports (message_id, reason) values (mid, 'spam'); out := out || text '13 B reported A msg ok';
  exception when others then out := out || ('FAIL 13 report: ' || sqlerrm); end;

  -- C joins by code typed loosely
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  begin perform join_room_by_code('ZZZZ-ZZZZ'); out := out || text 'FAIL 14 bad code joined';
  exception when others then out := out || ('14 bad code: ' || sqlerrm); end;
  out := out || format('15a code=%s typed=%s', code, lower(substr(code,1,4)) || '-' || lower(substr(code,5)));
  begin perform join_room_by_code(lower(substr(code,1,4)) || '-' || lower(substr(code,5)));
  exception when others then
    execute 'reset role';
    select string_agg(coalesce(invite_code,'null')||'/'||is_public, ',') into r from chat_rooms where id = room;
    out := out || format('FAIL 15 join: %s | stored=%s | c=%s a=%s b=%s', sqlerrm, r, c, a, b);
    execute 'set local role authenticated';
  end;
  select count(*) into n from messages where room_id = room; out := out || format('15 C joined by code, reads %s msgs', n);

  -- A: unread, mark read, remove C, owner powers
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select unread_count into n from list_rooms() where id = room; out := out || format('16 A unread=%s (1 on a live database; 0 inside one transaction, where every timestamp is equal)', n);
  perform mark_room_read(room);
  select unread_count into n from list_rooms() where id = room; out := out || format('17 A unread after read=%s', n);
  select count(*) into n from search_profiles(left((select username from profiles where id = c), 3), room); out := out || format('18 search finds %s', n);
  perform remove_room_member(room, c);
  perform set_config('request.jwt.claims', json_build_object('sub', c, 'role', 'authenticated')::text, true);
  select count(*) into n from messages where room_id = room; out := out || format('19 removed C reads %s msgs (want 0)', n);
  select count(*) into n from chat_rooms where id = room; out := out || format('19b removed C sees room rows=%s (want 0)', n);

  -- admin can delete messages in private group
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  delete from messages where room_id = room and user_id = b; get diagnostics n = row_count; out := out || format('20 owner deleted %s member msg', n);
  -- A leaves -> B owner
  perform leave_room(room);
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  out := out || format('21 after owner left, B role=%s', room_role(room));
  -- rate limit
  begin
    for i in 1..25 loop insert into messages (room_id, body) values (room, 'spam ' || i); end loop;
    out := out || text 'FAIL 22 no rate limit';
  exception when others then out := out || ('22 rate limit: ' || sqlerrm); end;
  perform leave_room(room);
  execute 'reset role';
  select count(*) into n from chat_rooms where id = room; out := out || format('23 empty group deleted: rows=%s', n);
  raise exception E'RESULTS (rolled back):\n%', array_to_string(out, E'\n');
end $t$;
