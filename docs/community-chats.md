# Community chats and private group chats

**Owner area:** Community (front end: Jamaria Miles) · **Added:** Nov 29, 2026
**Code:** `frontend/app/(tabs)/community.tsx`, `frontend/app/chat/[roomId].tsx`, `frontend/app/groupInfo/[roomId].tsx`, `frontend/lib/communityApi.ts`, `frontend/utils/chat.ts`
**Database:** `backend/supabase/migrations/20261129000000_private_group_chats.sql` + `20261129000100_private_group_chats_hardening.sql` (builds on `20260925000000_meals_favorites_community.sql`). **Applied to the live project Nov 29, 2026.**
**Tests:** `frontend/tests/chat.test.ts` (unit), `backend/supabase/tests/private_group_chats_test.sql` (two/three-user database security test)

## What it does

The Community tab already had **open rooms**: one per meal (Breakfast Club, Dinner Table, Sweet Tooth, Can't Decide…) plus rooms anyone could start, with live messages and recipe cards. This adds **private group chats** for roommates, families or a team planning meals together, and makes every chat easier to follow.

| For | What's new |
|---|---|
| Everyone | Chats are split into **Your private groups**, **Rooms you're in** and **Discover rooms**. Each one shows unread counts, a preview of the last message and when it was sent. The Chats tab shows the total unread. Opening a chat marks it read. |
| Starting a group | **New group** → name + icon → the group's info page opens so you can add people. Each group gets an 8-character **invite code** (e.g. `ABCD-23EF`, with no look-alike characters). |
| Joining | An owner or admin adds you by username, or you tap **Join with a code** and type the code. Case, spaces and dashes don't matter. |
| Group info | Shows the members and their roles. From here you can share the invite or make a new code (the old one stops working), add people, make or remove admins, remove members, rename the group, and leave it. |
| Safety | Press and hold any message to **report** it (spam, harassment, unsafe food advice, inappropriate, other) or **delete** it. You can delete your own messages, and an owner or admin can delete any message in their group. Sending is limited to 20 messages a minute. |

## Functional requirements

These extend the proposal's community feature (the cookbook and community area in the final product requirements). IDs are local to this feature.

| ID | Requirement | How it's met | Evidence |
|---|---|---|---|
| CC-FR-1 | A signed-in user can create a private group with a name (2–60 characters) and an icon. | `createGroup()` inserts a room with `is_public = false`. The creator joins automatically as **owner**, and a database trigger assigns the invite code. | DB test 1. Unit test: `validateRoomName` |
| CC-FR-2 | Only members can see a private group, its member list or its messages. | RLS on `chat_rooms`, `room_members` and `messages` uses `is_room_member()`. `list_rooms()` runs under RLS. | DB tests 2, 3, 19, 19b |
| CC-FR-3 | The owner or an admin can add a person by username. | `search_profiles()` matches on username prefix, needs at least 2 characters, returns at most 20 people and never the caller. `invite_to_room()` checks the caller's role. | DB tests 6, 7, 10, 18 |
| CC-FR-4 | A user can join a private group with its invite code, typed in any case and with or without separators. | `join_room_by_code()` and `normalize_invite_code()` on the server. `normalizeInviteCode` and `isValidInviteCode` on the device. | DB tests 14, 15. Unit tests: invite codes |
| CC-FR-5 | The owner or an admin can share the code and replace it, which invalidates the old one. | `regenerate_invite_code()`. Codes are only returned to the owner and admins. | DB tests 8, 9 |
| CC-FR-6 | Roles: the owner makes and removes admins. The owner removes anyone. Admins remove members only. | `set_member_role()` and `remove_room_member()`. The UI mirrors the same rules with `canRemoveMember` and `canChangeRoles`. | DB test 19. Unit tests: permissions |
| CC-FR-7 | A member can leave. If the owner leaves, the longest-serving admin (or, failing that, the longest-standing member) becomes owner. A group with no one left is deleted. | `leave_room()` | DB tests 21, 23 |
| CC-FR-8 | Members send text and recipe cards live, as in open rooms. | Existing `messages` table and Realtime subscription. Posting requires membership. | DB tests 5, 15 |
| CC-FR-9 | Unread counts per chat and in total. Opening a chat clears its count. | `room_members.last_read_at`, `mark_room_read()`, and the unread count in `list_rooms()`, which stops counting at 100 so the query stays cheap. | DB tests 8, 16, 17. Unit tests: room list |
| CC-FR-10 | Any member can report someone else's message. Users can delete their own messages, and group owners and admins can delete any message in their group. | `message_reports` table (one report per person per message) and the "group admins delete messages" policy. | DB tests 13, 20. Unit test: `canDeleteMessage` |
| CC-FR-11 | The owner or an admin can rename a group. A group can't be switched between private and public. | Column-level grants allow only name, emoji and description. A trigger keeps `is_public` and `is_default` unchanged. | DB test 11 |
| CC-FR-12 | Existing open rooms and default rooms keep working unchanged. | Public rooms have no code and no member cap, and are joined as before. | Manual DB check: a user joined Dinner Table, posted, and created an open room |

## Non-functional requirements

| Requirement | How this feature meets it | Evidence |
|---|---|---|
| **Privacy / NFR-5 (two-user row-level security)** | All rules live in Postgres (RLS, column-level grants, and functions that run with the database owner's rights but check the caller first), so a modified app can't get around them. Clients can't write roles, invite codes, member caps or ownership. Invite codes are hidden from plain members. | `backend/supabase/tests/private_group_chats_test.sql`: 23 checks across three accounts, all passing (see below). |
| **NFR-3 (connection handling)** | Every failed action shows a clear message. A dropped connection reads "You're offline or the connection dropped. Nothing was sent…". A message stays in the box until the server confirms it. Leave, delete, add and remove only show as done after the server succeeds. A delete hidden by RLS counts as a failure. | `friendlyChatError` (unit tests: friendly errors). `send()` clears the text box only after success. `deleteMessage()` checks the row count. |
| **Accessibility / NFR-6** | Every control has a screen-reader role and label. Room cards read out "private group, 4 members, 2 unread". Errors and notices are announced (`accessibilityLiveRegion`). Press-and-hold also works as a screen-reader action. Tap targets are at least 40 pt. Secondary text moved from `inactiveGray` to `textMuted`, and errors from `redAccent` to `redText`, for better contrast. Codes never use 0, O, 1, I or L. | Code review of the three screens. |
| **Safety first / age safeguard** | Recipe cards shared into any chat still follow the existing 21+ rule: under-21 accounts see "A recipe that isn't available on your account". The favorites picker filters with `ageAllowsRecipe`. | Unchanged code paths in `chat/[roomId].tsx`. |
| **Abuse resistance** | Rate limit of 20 messages per minute per person. Groups hold at most 50 people (`max_members`). About 10¹² possible codes, generated from `gen_random_uuid()`'s secure randomness. Reports go to `message_reports`. | DB test 22. Format check on `chat_rooms.invite_code`. |
| **Responsiveness** | `list_rooms()` does one pass with a lateral "last message" lookup that uses `messages_room_idx`. Unread counting stops at 100. A new `messages_user_time_idx` makes the rate-limit check an index lookup. Username search waits 250 ms after typing and ignores out-of-date replies. | Migration indexes. `groupInfo` search effect. |
| **Cost (500 MB free tier)** | Adds two small columns per membership, two per room, and one small table. Only text rows; no files. | Migration. |
| **Maintainability** | Pure rules sit in `utils/chat.ts`, mirroring the database so buttons are hidden when an action isn't allowed. The migration is safe to run more than once. Older databases still work with the new app because of fallbacks in `listRooms()`. | 18 unit tests. Migration run twice locally without errors. |

### Database security test results (Nov 29, 2026)

Run on a local Postgres 16 with the BiteWise chat schema, and again on the live Supabase project (Postgres 17) after applying the migration, using three distinct real accounts. All checks pass in both. It always rolls back, so nothing is written.

```
1  create: code=GGU85MPG owner_role=owner
2  B sees room rows=0                    3  B list_rooms rows=0
4  B direct join blocked (RLS)           5  B post blocked (RLS)
6  B self-invite blocked                 7  A invited B
8  B list: role=member code=(hidden) preview=welcome
9  B regenerate blocked                  10 B invite blocked
11 make public blocked                   12 self-promote blocked
13 B reported A's message                14 bad code rejected
15 C joined by code typed "ggu8-5mpg"    18 username search works
19 removed C reads 0 messages, sees 0 rooms
20 owner deleted a member's message      21 owner left → B became owner
22 rate limit stops the 21st message     23 empty group deleted
```

Trial runs on the live project, inside transactions that were rolled back, found two bugs. Both were fixed before release:

- The code-generator trigger needed elevated rights.
- `insert … returning` needed the creator to see their own room.

## Data model changes

- `chat_rooms`: new columns `invite_code text unique` (private groups only, 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`) and `max_members int default 50`.
- `room_members`: new columns `role` (`owner`, `admin` or `member`) and `last_read_at`.
- `message_reports`: new table with columns `message_id`, `reporter_id`, `reason`, `details` and `created_at`. Each person can report a message once.
- New functions: `invite_to_room`, `join_room_by_code`, `regenerate_invite_code`, `remove_room_member`, `set_member_role`, `leave_room`, `mark_room_read` and `search_profiles`, plus a richer `list_rooms`.

## How to release

1. ✅ Done Nov 29: both migrations are applied to the live project (`jlqlplmqnisminaovbre`). For a fresh database, apply them in order with `npx supabase db push`.
2. Optional: run `backend/supabase/tests/private_group_chats_test.sql` in the SQL editor. It rolls back on its own, and no line should start with `FAIL`.
3. `cd frontend && npx jest && npx tsc --noEmit -p .`
4. `npx expo start -c`, then run through the phone checklist below.

## Phone test checklist

- [ ] Two accounts: A makes a group, adds B by username. B sees it under **Your private groups** and C (not added) doesn't see it anywhere.
- [ ] A shares the code and C joins with it typed in lowercase with a dash.
- [ ] A makes a new code; the old code now fails with a clear message.
- [ ] B sends a message → A's Community tab shows an unread badge; opening the chat clears it.
- [ ] B reports A's message; A deletes B's message; B can't delete A's.
- [ ] A removes C → C's chat says it's private/no longer exists.
- [ ] A leaves → B is now owner.
- [ ] Airplane mode: sending shows the offline message and keeps the text; nothing appears as sent.
- [ ] VoiceOver/TalkBack: room cards, buttons, code and message options are announced.

## Known limits / not included

- **No accept step for invites:** being added puts you straight into the group, as in most group chat apps. You can leave at any time.
- **No push notifications:** unread badges update when the Community tab is opened or refreshed.
- **No review screen for reports:** reports are reviewed in the Supabase dashboard (`message_reports`).
- **Deletes aren't live:** a deleted message disappears for others the next time they open the chat.
- **No message editing.**
