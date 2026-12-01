import { describe, expect, it } from '@jest/globals';
import {
  GROUP_MAX_MEMBERS, INVITE_ALPHABET, MESSAGE_MAX, canChangeRoles, canDeleteMessage, canManageGroup,
  canRemoveMember, formatInviteCode, friendlyChatError, inviteMessage, isValidInviteCode, memberLine,
  normalizeInviteCode, relativeTime, sectionRooms, sortMembers, totalUnread, unreadBadge, validateMessage,
  validateRoomName, type RoomLike,
} from '../utils/chat';

describe('invite codes', () => {
  it('normalizes the way the database does (case, dashes, spaces)', () => {
    expect(normalizeInviteCode('ab-cd 23ef')).toBe('ABCD23EF');
    expect(normalizeInviteCode(' ABCD-23EF ')).toBe('ABCD23EF');
    expect(normalizeInviteCode('')).toBe('');
  });

  it('accepts only 8 characters from the look-alike-free alphabet', () => {
    expect(isValidInviteCode('ABCD-23EF')).toBe(true);
    expect(isValidInviteCode('abcd23ef')).toBe(true);
    expect(isValidInviteCode('ABCD23E')).toBe(false);      // too short
    expect(isValidInviteCode('ABCD23EFG')).toBe(false);    // too long
    expect(isValidInviteCode('ABCD0OIL')).toBe(false);     // 0, O, I, L are never used
  });

  it('uses a 31-symbol alphabet without 0, O, 1, I or L', () => {
    expect(INVITE_ALPHABET).toHaveLength(31);
    for (const ch of '01OIL') expect(INVITE_ALPHABET.includes(ch)).toBe(false);
  });

  it('formats as ABCD-23EF and builds a share message', () => {
    expect(formatInviteCode('abcd23ef')).toBe('ABCD-23EF');
    expect(formatInviteCode(null)).toBe('');
    expect(inviteMessage('Apt 4B', 'ABCD23EF')).toContain('ABCD-23EF');
    expect(inviteMessage('Apt 4B', 'ABCD23EF')).toContain('Apt 4B');
  });
});

describe('validation', () => {
  it('room names are 2 to 60 characters', () => {
    expect(validateRoomName('A')).not.toBeNull();
    expect(validateRoomName('   ')).not.toBeNull();
    expect(validateRoomName('Roomies')).toBeNull();
    expect(validateRoomName('x'.repeat(61))).not.toBeNull();
  });

  it('messages need text or a recipe, up to the database limit', () => {
    expect(validateMessage('  ')).not.toBeNull();
    expect(validateMessage('', true)).toBeNull();
    expect(validateMessage('hi')).toBeNull();
    expect(validateMessage('x'.repeat(MESSAGE_MAX + 1))).not.toBeNull();
  });
});

describe('permissions mirror the database', () => {
  it('owners and admins manage; members do not', () => {
    expect(canManageGroup('owner')).toBe(true);
    expect(canManageGroup('admin')).toBe(true);
    expect(canManageGroup('member')).toBe(false);
    expect(canManageGroup(null)).toBe(false);
  });

  it('owners remove anyone but themselves; admins remove only members', () => {
    expect(canRemoveMember('owner', 'admin', false)).toBe(true);
    expect(canRemoveMember('owner', 'owner', true)).toBe(false);
    expect(canRemoveMember('admin', 'member', false)).toBe(true);
    expect(canRemoveMember('admin', 'admin', false)).toBe(false);
    expect(canRemoveMember('member', 'member', false)).toBe(false);
  });

  it('only the owner changes roles', () => {
    expect(canChangeRoles('owner')).toBe(true);
    expect(canChangeRoles('admin')).toBe(false);
  });

  it('you delete your own messages; group admins delete any in a private group only', () => {
    expect(canDeleteMessage({ mine: true, myRole: 'member', isPublic: true })).toBe(true);
    expect(canDeleteMessage({ mine: false, myRole: 'admin', isPublic: false })).toBe(true);
    expect(canDeleteMessage({ mine: false, myRole: 'owner', isPublic: true })).toBe(false);
    expect(canDeleteMessage({ mine: false, myRole: 'member', isPublic: false })).toBe(false);
  });

  it('lists the owner first, then admins, then members by name', () => {
    const sorted = sortMembers([
      { role: 'member' as const, username: 'zoe' },
      { role: 'admin' as const, username: 'bo' },
      { role: 'member' as const, username: 'al' },
      { role: 'owner' as const, username: 'max' },
    ]);
    expect(sorted.map(m => m.username)).toEqual(['max', 'bo', 'al', 'zoe']);
  });
});

describe('room list', () => {
  const room = (id: string, over: Partial<RoomLike>): RoomLike => ({
    id, isPublic: true, isDefault: false, joined: false, unreadCount: 0, lastMessageAt: null, ...over,
  });

  it('splits into private groups, joined rooms and rooms to discover', () => {
    const s = sectionRooms([
      room('g1', { isPublic: false, joined: true }),
      room('r1', { joined: true }),
      room('r2', {}),
    ]);
    expect(s.groups.map(r => r.id)).toEqual(['g1']);
    expect(s.joined.map(r => r.id)).toEqual(['r1']);
    expect(s.discover.map(r => r.id)).toEqual(['r2']);
  });

  it('never lists a private group you are not in', () => {
    const s = sectionRooms([room('g', { isPublic: false, joined: false })]);
    expect([...s.groups, ...s.joined, ...s.discover]).toHaveLength(0);
  });

  it('puts unread first, then the most recent', () => {
    const s = sectionRooms([
      room('old', { isPublic: false, joined: true, lastMessageAt: '2026-11-01T00:00:00Z' }),
      room('new', { isPublic: false, joined: true, lastMessageAt: '2026-11-20T00:00:00Z' }),
      room('unread', { isPublic: false, joined: true, unreadCount: 2, lastMessageAt: '2026-10-01T00:00:00Z' }),
    ]);
    expect(s.groups.map(r => r.id)).toEqual(['unread', 'new', 'old']);
  });

  it('counts unread only in rooms you joined and caps the badge', () => {
    expect(totalUnread([{ unreadCount: 3, joined: true }, { unreadCount: 9, joined: false }])).toBe(3);
    expect(unreadBadge(0)).toBe('');
    expect(unreadBadge(7)).toBe('7');
    expect(unreadBadge(150)).toBe('99+');
  });

  it('describes size and privacy', () => {
    expect(memberLine(1, true)).toBe('1 member');
    expect(memberLine(4, false)).toBe(`4 members of ${GROUP_MAX_MEMBERS} · Private`);
  });

  it('shows short relative times', () => {
    const now = new Date('2026-11-29T18:00:00');
    expect(relativeTime(null, now)).toBe('');
    expect(relativeTime(new Date('2026-11-29T17:59:40').toISOString(), now)).toBe('now');
    expect(relativeTime(new Date('2026-11-29T17:45:00').toISOString(), now)).toBe('15m');
    expect(relativeTime(new Date('2026-11-29T09:00:00').toISOString(), now)).toBe('9h');
    expect(relativeTime(new Date('2026-11-28T20:00:00').toISOString(), now)).toBe('Yesterday');
    expect(relativeTime(new Date('2026-10-03T10:00:00').toISOString(), now)).toBe('Oct 3');
  });
});

describe('friendly errors (NFR-3)', () => {
  it('says clearly when the connection dropped and that nothing was sent', () => {
    const msg = friendlyChatError(new TypeError('Network request failed'));
    expect(msg).toMatch(/offline|connection/i);
    expect(msg).toMatch(/nothing was sent/i);
    expect(friendlyChatError(new Error('Failed to fetch'))).toMatch(/connection/i);
  });

  it('passes through the database’s own plain-language messages', () => {
    expect(friendlyChatError(new Error('This group is full (50 people max).'))).toBe('This group is full (50 people max).');
    expect(friendlyChatError(new Error("You're sending messages too fast. Wait a moment and try again."))).toMatch(/too fast/);
    expect(friendlyChatError(new Error("That code doesn't match a group. Check it and try again."))).toMatch(/code/);
  });

  it('hides raw database errors behind plain words', () => {
    expect(friendlyChatError(new Error('new row violates row-level security policy for table "messages"'))).toMatch(/access/);
    expect(friendlyChatError(new Error('duplicate key value violates unique constraint "message_reports_message_id_reporter_id_key"'))).toMatch(/already reported/);
    expect(friendlyChatError(new Error('JWT expired'))).toMatch(/sign in/i);
    expect(friendlyChatError(new Error('weird internal thing'), 'Fallback.')).toBe('Fallback.');
    expect(friendlyChatError(undefined, 'Fallback.')).toBe('Fallback.');
  });
});
