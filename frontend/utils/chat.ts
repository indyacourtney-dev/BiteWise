// utils/chat.ts
//
// Pure rules for Community chats and private groups: input checks, invite
// codes, sorting rooms into sections, unread labels, and turning database /
// network errors into words people understand. No React, no Supabase, so all
// of it is covered by tests/chat.test.ts.
//
// The database enforces the same limits (see
// backend/supabase/migrations/20261129000000_private_group_chats.sql); these
// checks exist so people get an instant, clear message instead of a round trip.

export const ROOM_NAME_MIN = 2;
export const ROOM_NAME_MAX = 60;
export const ROOM_DESCRIPTION_MAX = 280;
export const MESSAGE_MAX = 2000;
export const INVITE_CODE_LENGTH = 8;
export const GROUP_MAX_MEMBERS = 50;
export const SEARCH_MIN_CHARS = 2;

/** Same alphabet as gen_invite_code(): no 0/O, 1/I/L look-alikes. */
export const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export type RoomRole = 'owner' | 'admin' | 'member';

export const REPORT_REASONS = [
  { key: 'spam', label: 'Spam or ads' },
  { key: 'harassment', label: 'Mean or harassing' },
  { key: 'unsafe_food', label: 'Unsafe food advice' },
  { key: 'inappropriate', label: 'Inappropriate' },
  { key: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['key'];

// ============================================
// VALIDATION
// ============================================

/** null when fine, otherwise the message to show. */
export function validateRoomName(name: string): string | null {
  const n = name.trim();
  if (n.length < ROOM_NAME_MIN) return `Give it a name (at least ${ROOM_NAME_MIN} letters).`;
  if (n.length > ROOM_NAME_MAX) return `Keep the name under ${ROOM_NAME_MAX} characters.`;
  return null;
}

export function validateMessage(body: string, hasRecipe = false): string | null {
  if (!body.trim() && !hasRecipe) return 'Type a message first.';
  if (body.length > MESSAGE_MAX) return `Messages can be up to ${MESSAGE_MAX} characters.`;
  return null;
}

// ============================================
// INVITE CODES
// ============================================

/** "ab-cd 23ef" -> "ABCD23EF" (matches normalize_invite_code() in the database). */
export function normalizeInviteCode(input: string): string {
  return (input ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

/** True once the typed code could be a real one, so the Join button can light up. */
export function isValidInviteCode(input: string): boolean {
  const code = normalizeInviteCode(input);
  return code.length === INVITE_CODE_LENGTH && [...code].every(ch => INVITE_ALPHABET.includes(ch));
}

/** "ABCD23EF" -> "ABCD-23EF", easier to read out loud or copy by hand. */
export function formatInviteCode(code: string | null | undefined): string {
  const c = normalizeInviteCode(code ?? '');
  return c.length === INVITE_CODE_LENGTH ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
}

/** The text that "Share invite" sends. */
export function inviteMessage(groupName: string, code: string): string {
  return `Join my BiteWise group "${groupName}"! Open Community → Join with a code and enter ${formatInviteCode(code)}.`;
}

// ============================================
// PERMISSIONS (mirror the database rules, for showing/hiding buttons)
// ============================================

export function canManageGroup(role: RoomRole | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

/** Owners remove anyone but themselves; admins remove plain members. */
export function canRemoveMember(myRole: RoomRole | null | undefined, theirRole: RoomRole, isSelf: boolean): boolean {
  if (isSelf) return false;
  if (myRole === 'owner') return true;
  return myRole === 'admin' && theirRole === 'member';
}

export function canChangeRoles(myRole: RoomRole | null | undefined): boolean {
  return myRole === 'owner';
}

/** In a private group, owners/admins can delete anyone's message; everyone can delete their own. */
export function canDeleteMessage(opts: { mine: boolean; myRole: RoomRole | null | undefined; isPublic: boolean }): boolean {
  return opts.mine || (!opts.isPublic && canManageGroup(opts.myRole));
}

export function roleLabel(role: RoomRole): string {
  return role === 'owner' ? 'Owner' : role === 'admin' ? 'Admin' : 'Member';
}

/** Owner first, then admins, then members; alphabetical inside each. */
export function sortMembers<T extends { role: RoomRole; username: string | null }>(members: T[]): T[] {
  const rank: Record<RoomRole, number> = { owner: 0, admin: 1, member: 2 };
  return [...members].sort((a, b) =>
    rank[a.role] - rank[b.role] || (a.username ?? '').localeCompare(b.username ?? ''));
}

// ============================================
// ROOM LIST
// ============================================

export interface RoomLike {
  id: string;
  isPublic: boolean;
  isDefault: boolean;
  joined: boolean;
  unreadCount: number;
  lastMessageAt: string | null;
}

export interface RoomSections<T> {
  /** Private groups you're in. */
  groups: T[];
  /** Public rooms you've joined. */
  joined: T[];
  /** Public rooms you haven't joined yet. */
  discover: T[];
}

/** Groups and joined rooms: unread first, then most recent activity. */
export function sectionRooms<T extends RoomLike>(rooms: T[]): RoomSections<T> {
  const byActivity = (a: T, b: T) =>
    Number(b.unreadCount > 0) - Number(a.unreadCount > 0) ||
    (b.lastMessageAt ?? '').localeCompare(a.lastMessageAt ?? '');
  return {
    groups: rooms.filter(r => !r.isPublic && r.joined).sort(byActivity),
    joined: rooms.filter(r => r.isPublic && r.joined).sort(byActivity),
    discover: rooms.filter(r => r.isPublic && !r.joined),
  };
}

export function totalUnread(rooms: { unreadCount: number; joined: boolean }[]): number {
  return rooms.reduce((n, r) => n + (r.joined ? r.unreadCount : 0), 0);
}

/** Badge text: "", "3", "99+". */
export function unreadBadge(count: number): string {
  if (!count || count < 1) return '';
  return count > 99 ? '99+' : String(count);
}

/** "now", "5m", "3h", "Yesterday", "Mon", "Nov 3". */
export function relativeTime(iso: string | null, now: Date = new Date()): string {
  if (!iso) return '';
  const t = new Date(iso);
  const mins = Math.floor((now.getTime() - t.getTime()) / 60000);
  if (mins < 1) return 'now';
  if (mins < 60) return `${mins}m`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (t.getTime() >= startOfToday) return `${Math.floor(mins / 60)}h`;
  if (t.getTime() >= startOfToday - 86400000) return 'Yesterday';
  if (t.getTime() >= startOfToday - 6 * 86400000) return t.toLocaleDateString('en-US', { weekday: 'short' });
  return t.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Member count line, e.g. "4 members · Private". */
export function memberLine(count: number, isPublic: boolean, max = GROUP_MAX_MEMBERS): string {
  const people = `${count} member${count === 1 ? '' : 's'}`;
  return isPublic ? people : `${people} of ${max} · Private`;
}

// ============================================
// ERRORS (NFR-3: clear message; never report a failed write as done)
// ============================================

/** Turns a thrown error into one short sentence for the screen. */
export function friendlyChatError(e: unknown, fallback = 'Something went wrong. Try again.'): string {
  const raw = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const msg = raw.toLowerCase();
  if (!raw) return fallback;
  if (/failed to fetch|network request failed|networkerror|load failed|timed? ?out|fetch failed/.test(msg)) {
    return "You're offline or the connection dropped. Nothing was sent — check your connection and try again.";
  }
  if (msg.includes('jwt') || msg.includes('not authenticated') || msg.includes('sign in first')) {
    return 'Your session ended. Sign in again to keep chatting.';
  }
  if (msg.includes('row-level security') || msg.includes('permission denied')) {
    return "You don't have access to do that here.";
  }
  if (msg.includes('duplicate key') && msg.includes('message_reports')) {
    return "You've already reported this message. Thanks — we'll take a look.";
  }
  // Messages written for people in the database functions pass straight through.
  if (/too fast|is full|doesn't match a group|only the group|can't remove|couldn't find|doesn't exist|use leave group/.test(msg)) {
    return raw;
  }
  return fallback;
}
