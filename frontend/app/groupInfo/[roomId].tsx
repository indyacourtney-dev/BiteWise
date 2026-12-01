// app/groupInfo/[roomId].tsx — a private group's info page (Nov 2026)
//
//   * name and icon (owners/admins can rename)
//   * invite code: share it, or make a new one so the old one stops working
//   * add people by username (owners/admins)
//   * members, with roles: the owner makes admins; owners remove anyone,
//     admins remove members
//   * leave the group (ownership passes on; an empty group is deleted)
//
// Every rule here is also enforced by the database
// (20261129000000_private_group_chats.sql); the screen only hides buttons
// people can't use.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, ScrollView, Share, StyleSheet, Text, TextInput, TouchableOpacity, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import FontAwesome from '@expo/vector-icons/FontAwesome';

import Avatar from '@/components/Avatar';
import { Card, PrimaryButton, ScreenHeader, SecondaryButton, SectionLabel } from '@/components/ui';
import { COLORS } from '@/constants/Colors';
import { useAuth } from '@/context/AuthContext';
import {
  addMember, fetchMembers, getRoom, leaveRoom, regenerateInviteCode, removeMember, searchPeople,
  setMemberRole, updateGroup, type ChatRoom, type PersonResult, type RoomMember,
} from '@/lib/communityApi';
import {
  ROOM_NAME_MAX, SEARCH_MIN_CHARS, canChangeRoles, canManageGroup, canRemoveMember, formatInviteCode,
  friendlyChatError, inviteMessage, memberLine, roleLabel, sortMembers, validateRoomName,
} from '@/utils/chat';

export default function GroupInfoScreen() {
  const { roomId, new: isNew } = useLocalSearchParams<{ roomId: string; new?: string }>();
  const router = useRouter();
  const { user } = useAuth();

  const [room, setRoom] = useState<ChatRoom | null>(null);
  const [members, setMembers] = useState<RoomMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(isNew ? 'Group created! Add people below or share the code.' : null);

  // Rename
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');

  // Add people
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PersonResult[]>([]);
  const [searching, setSearching] = useState(false);
  const searchSeq = useRef(0);

  // Two-tap confirmations: the key of the action waiting for its second tap.
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!roomId) return;
    try {
      const [r, m] = await Promise.all([getRoom(roomId), fetchMembers(roomId)]);
      setRoom(r);
      setMembers(m);
      if (r) setName(r.name);
    } catch (e) {
      setError(friendlyChatError(e, 'Could not load the group.'));
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => { load(); }, [load]);

  // Search as you type (ignores answers to older keystrokes).
  useEffect(() => {
    if (!roomId || query.trim().length < SEARCH_MIN_CHARS) { setResults([]); return; }
    const seq = ++searchSeq.current;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const found = await searchPeople(query, roomId);
        if (seq === searchSeq.current) setResults(found);
      } catch (e) {
        if (seq === searchSeq.current) setError(friendlyChatError(e, 'Search didn’t work. Try again.'));
      } finally {
        if (seq === searchSeq.current) setSearching(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, roomId]);

  const myRole = room?.role ?? null;
  const manage = canManageGroup(myRole);
  const sorted = useMemo(() => sortMembers(members), [members]);

  /** Runs an action, shows a clear result, and never reports a failure as done (NFR-3). */
  const run = async (key: string, action: () => Promise<void>, done: string, fallback: string) => {
    setBusy(key);
    setError(null);
    setNotice(null);
    setConfirm(null);
    try {
      await action();
      setNotice(done);
      await load();
    } catch (e) {
      setError(friendlyChatError(e, fallback));
    } finally {
      setBusy(null);
    }
  };

  const shareInvite = async () => {
    if (!room?.inviteCode) return;
    try {
      await Share.share({ message: inviteMessage(room.name, room.inviteCode) });
    } catch {
      setNotice(`Code: ${formatInviteCode(room.inviteCode)}`);
    }
  };

  const saveName = () => {
    const problem = validateRoomName(name);
    if (problem) return setError(problem);
    run('rename', async () => { await updateGroup(room!.id, { name }); setEditing(false); }, 'Name updated.', 'Could not rename the group.');
  };

  const leave = () => {
    if (confirm !== 'leave') return setConfirm('leave');
    run('leave', async () => {
      await leaveRoom(room!.id);
      router.replace('/community');
    }, 'You left the group.', 'Could not leave. Try again.');
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <ScreenHeader title="Group info" />
        <ActivityIndicator color={COLORS.darkNavy} style={{ marginTop: 40 }} />
      </SafeAreaView>
    );
  }

  if (!room || !room.joined) {
    return (
      <SafeAreaView style={styles.safe}>
        <ScreenHeader title="Group info" />
        <Text style={styles.center}>{error ?? 'This group is private or no longer exists.'}</Text>
      </SafeAreaView>
    );
  }

  const nextOwner = sorted.find(m => m.userId !== user?.id && m.role === 'admin') ?? sorted.find(m => m.userId !== user?.id);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScreenHeader title="Group info" />
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Name */}
        <View style={styles.hero}>
          <Text style={styles.heroEmoji}>{room.emoji}</Text>
          {editing ? (
            <View style={styles.renameRow}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                value={name}
                onChangeText={setName}
                maxLength={ROOM_NAME_MAX}
                autoFocus
                accessibilityLabel="Group name"
                onSubmitEditing={saveName}
              />
              <SecondaryButton label="Save" compact onPress={saveName} disabled={busy === 'rename'} />
            </View>
          ) : (
            <TouchableOpacity
              onPress={manage ? () => setEditing(true) : undefined}
              disabled={!manage}
              accessibilityRole={manage ? 'button' : 'header'}
              accessibilityLabel={manage ? `${room.name}. Rename group` : room.name}
            >
              <Text style={styles.heroName}>{room.name} {manage ? <FontAwesome name="pencil" size={15} color={COLORS.textMuted} /> : null}</Text>
            </TouchableOpacity>
          )}
          <Text style={styles.heroSub}>🔒 {memberLine(room.memberCount, false, room.maxMembers)}</Text>
        </View>

        {notice ? <Text style={styles.notice} accessibilityLiveRegion="polite">{notice}</Text> : null}
        {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}

        {/* Invite code */}
        {manage && room.inviteCode ? (
          <Card tone="yellow" style={styles.block}>
            <SectionLabel tone="gold">INVITE CODE</SectionLabel>
            <Text style={styles.code} selectable accessibilityLabel={`Invite code ${room.inviteCode.split('').join(' ')}`}>
              {formatInviteCode(room.inviteCode)}
            </Text>
            <Text style={styles.small}>Anyone with this code can join. Make a new one if it got shared too widely; the old one stops working.</Text>
            <View style={styles.row}>
              <PrimaryButton label="Share invite" icon="share" onPress={shareInvite} style={{ flex: 1 }} />
              <SecondaryButton
                label={confirm === 'code' ? 'Tap again' : 'New code'}
                icon="refresh"
                onPress={() => (confirm === 'code'
                  ? run('code', async () => { await regenerateInviteCode(room.id); }, 'New code made. The old one no longer works.', 'Could not make a new code.')
                  : setConfirm('code'))}
                disabled={busy === 'code'}
              />
            </View>
          </Card>
        ) : null}

        {/* Add people */}
        {manage ? (
          <View style={styles.block}>
            <SectionLabel>ADD PEOPLE</SectionLabel>
            <TextInput
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              placeholder="Search by username"
              placeholderTextColor={COLORS.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              accessibilityLabel="Search people by username"
            />
            {searching ? <ActivityIndicator color={COLORS.darkNavy} style={{ marginTop: 8 }} /> : null}
            {!searching && query.trim().length >= SEARCH_MIN_CHARS && results.length === 0 ? (
              <Text style={styles.small}>No one with a username starting “{query.trim()}”.</Text>
            ) : null}
            {results.map(p => (
              <View key={p.id} style={styles.personRow}>
                <Avatar url={p.avatarUrl} emoji={p.avatarEmoji} size={36} label={`${p.username ?? 'BiteWise cook'}'s profile picture`} />
                <Text style={styles.personName} numberOfLines={1}>{p.username ?? 'BiteWise cook'}</Text>
                {p.alreadyMember ? (
                  <Text style={styles.small}>In group</Text>
                ) : (
                  <SecondaryButton
                    label="Add"
                    icon="plus"
                    compact
                    disabled={busy === `add:${p.id}`}
                    onPress={() => run(`add:${p.id}`, async () => {
                      await addMember(room.id, p.id);
                      setResults(prev => prev.map(x => (x.id === p.id ? { ...x, alreadyMember: true } : x)));
                    }, `${p.username ?? 'They'} can now see the group.`, 'Could not add them.')}
                  />
                )}
              </View>
            ))}
          </View>
        ) : null}

        {/* Members */}
        <View style={styles.block}>
          <SectionLabel>MEMBERS · {members.length}</SectionLabel>
          {sorted.map(m => {
            const isSelf = m.userId === user?.id;
            const removable = canRemoveMember(myRole, m.role, isSelf);
            const roleKey = `role:${m.userId}`;
            const removeKey = `remove:${m.userId}`;
            return (
              <View key={m.userId} style={styles.personRow}>
                <Avatar url={m.avatarUrl} emoji={m.avatarEmoji} size={36} label={`${m.username ?? 'BiteWise cook'}'s profile picture`} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.personName} numberOfLines={1}>{m.username ?? 'BiteWise cook'}{isSelf ? ' (you)' : ''}</Text>
                  <Text style={styles.small}>{roleLabel(m.role)}</Text>
                </View>
                {canChangeRoles(myRole) && !isSelf ? (
                  <TouchableOpacity
                    onPress={() => run(roleKey, () => setMemberRole(room.id, m.userId, m.role === 'admin' ? 'member' : 'admin'),
                      m.role === 'admin' ? 'No longer an admin.' : 'Now an admin.', 'Could not change their role.')}
                    disabled={busy === roleKey}
                    accessibilityRole="button"
                    style={styles.linkBtn}
                  >
                    <Text style={styles.link}>{m.role === 'admin' ? 'Remove admin' : 'Make admin'}</Text>
                  </TouchableOpacity>
                ) : null}
                {removable ? (
                  <TouchableOpacity
                    onPress={() => (confirm === removeKey
                      ? run(removeKey, () => removeMember(room.id, m.userId), 'Removed from the group.', 'Could not remove them.')
                      : setConfirm(removeKey))}
                    disabled={busy === removeKey}
                    accessibilityRole="button"
                    accessibilityLabel={confirm === removeKey ? `Tap again to remove ${m.username ?? 'this person'}` : `Remove ${m.username ?? 'this person'}`}
                    style={styles.linkBtn}
                  >
                    <Text style={[styles.link, { color: COLORS.redText }]}>{confirm === removeKey ? 'Tap again' : 'Remove'}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}
        </View>

        <Card style={styles.block}>
          <Text style={styles.privacyTitle}>🔒 Who can see this group</Text>
          <Text style={styles.small}>
            Only members can see the group, its members and its messages. People who leave or are removed lose access right away.
            Press and hold any message to report it.
          </Text>
        </Card>

        <TouchableOpacity
          style={styles.leaveBtn}
          onPress={leave}
          disabled={busy === 'leave'}
          accessibilityRole="button"
          accessibilityLabel={confirm === 'leave' ? 'Tap again to leave the group' : 'Leave group'}
        >
          {busy === 'leave' ? <ActivityIndicator color={COLORS.redText} /> : (
            <Text style={styles.leaveText}>{confirm === 'leave' ? 'Tap again to leave' : 'Leave group'}</Text>
          )}
        </TouchableOpacity>
        {confirm === 'leave' ? (
          <Text style={[styles.small, { textAlign: 'center' }]}>
            {myRole === 'owner'
              ? nextOwner ? `${nextOwner.username ?? 'Another member'} will become the owner.` : 'You’re the last one here, so the group and its messages will be deleted.'
              : 'You can rejoin later with the invite code.'}
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  scroll: { padding: 20, paddingBottom: 60, gap: 4 },
  center: { textAlign: 'center', color: COLORS.textMuted, marginTop: 40, paddingHorizontal: 30, lineHeight: 20 },
  hero: { alignItems: 'center', gap: 4, marginBottom: 10 },
  heroEmoji: { fontSize: 56 },
  heroName: { fontSize: 22, fontWeight: '700', color: COLORS.darkNavy, textAlign: 'center' },
  heroSub: { fontSize: 13, color: COLORS.textMuted },
  renameRow: { flexDirection: 'row', gap: 8, alignItems: 'center', alignSelf: 'stretch' },
  block: { marginTop: 14, gap: 8 },
  code: { fontSize: 30, fontWeight: '800', letterSpacing: 4, color: COLORS.darkNavy, textAlign: 'center', marginVertical: 4 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center', marginTop: 4 },
  small: { fontSize: 13, color: COLORS.textMuted, lineHeight: 18 },
  input: {
    backgroundColor: COLORS.cardWhite, borderRadius: 12, borderWidth: 1, borderColor: COLORS.borderLight,
    paddingHorizontal: 14, paddingVertical: 10, fontSize: 15, color: COLORS.textDark,
  },
  personRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: COLORS.cardWhite,
    borderRadius: 14, borderWidth: 1, borderColor: COLORS.borderLight, padding: 10, minHeight: 56,
  },
  personName: { flex: 1, fontSize: 15, fontWeight: '600', color: COLORS.textDark },
  linkBtn: { paddingVertical: 8, paddingHorizontal: 6, minHeight: 40, justifyContent: 'center' },
  link: { fontSize: 13, fontWeight: '700', color: COLORS.darkNavy },
  privacyTitle: { fontSize: 15, fontWeight: '700', color: COLORS.darkNavy, marginBottom: 4 },
  notice: { color: COLORS.green, fontSize: 13, textAlign: 'center', marginTop: 6 },
  error: { color: COLORS.redText, fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 18 },
  leaveBtn: {
    marginTop: 22, borderRadius: 14, borderWidth: 1, borderColor: COLORS.redText, paddingVertical: 14,
    alignItems: 'center', minHeight: 48, justifyContent: 'center',
  },
  leaveText: { color: COLORS.redText, fontWeight: '700', fontSize: 15 },
});
