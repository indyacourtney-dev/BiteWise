// app/(tabs)/community.tsx — Task 1.7 (+ private groups, Nov 2026)
//
// Two ways BiteWise users help each other decide:
//   Chats         Private groups   only the people you add (or who have the
//                                  group's code) can see them
//                 Rooms            one per meal (Breakfast Club, Dinner Table,
//                                  Sweet Tooth, Can't Decide...) plus open rooms
//                                  users start themselves
//   Home recipes  recipes users share from their own kitchens; they join the
//                 recipe database, so they're suggested to everyone
//                 (Decide for Me, pantry matching) and can be hearted

import React, { useCallback, useMemo, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, TextInput, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomTabBarHeight } from 'expo-router/js-tabs';
import { useFocusEffect, useRouter } from 'expo-router';
import FontAwesome from '@expo/vector-icons/FontAwesome';

import MealTypePicker from '@/components/MealTypePicker';
import RecipeListCard from '@/components/RecipeListCard';
import { HelpButton } from '@/components/Help';
import { COLORS } from '@/constants/Colors';
import { useAuth } from '@/context/AuthContext';
import { useApp } from '@/context/AppContext';
import { configured } from '@/lib/supabase';
import { createRoom, fetchCommunityRecipes, joinByCode, listRooms, type ChatRoom } from '@/lib/communityApi';
import { MEAL_INFO } from '@/utils/meals';
import { ageAllowsRecipe } from '@/utils/matching';
import {
  ROOM_NAME_MAX, friendlyChatError, isValidInviteCode, memberLine, relativeTime, sectionRooms,
  totalUnread, unreadBadge, validateRoomName,
} from '@/utils/chat';
import type { MealType, Recipe } from '@/types';

type Section = 'rooms' | 'recipes';
type FormMode = 'group' | 'room' | 'code' | null;
const ROOM_EMOJIS = ['💬', '🍳', '🥗', '🌮', '🍝', '🍰', '🌱', '🔥', '👨‍👩‍👧', '🏋️', '🏠', '🎓'];

export default function CommunityScreen() {
  const router = useRouter();
  const tabBarHeight = useBottomTabBarHeight();
  const { user } = useAuth();
  const { mealType, preferences } = useApp();

  const [section, setSection] = useState<Section>('rooms');
  const [rooms, setRooms] = useState<ChatRoom[] | null>(null);
  const [recipes, setRecipes] = useState<Recipe[] | null>(null);
  const [recipeMeal, setRecipeMeal] = useState<MealType>(mealType);
  const [sort, setSort] = useState<'new' | 'popular'>('popular');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // New group / new room / join-with-code form
  const [form, setForm] = useState<FormMode>(null);
  const [roomName, setRoomName] = useState('');
  const [roomEmoji, setRoomEmoji] = useState(ROOM_EMOJIS[0]);
  const [code, setCode] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!configured) return;
    setError(null);
    try {
      if (section === 'rooms') setRooms(await listRooms());
      // Age safeguard: recipes made with alcohol only for 21+.
      else setRecipes((await fetchCommunityRecipes({ mealType: recipeMeal, sort })).filter(r => ageAllowsRecipe(r, preferences)));
    } catch (e) {
      setError(friendlyChatError(e, 'Could not load. Pull down to try again.'));
    }
  }, [section, recipeMeal, sort, preferences]);

  // Reload whenever the tab is shown (new messages / recipes since last time).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const sections = useMemo(() => sectionRooms(rooms ?? []), [rooms]);
  const unread = useMemo(() => totalUnread(rooms ?? []), [rooms]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const openForm = (mode: FormMode) => {
    setForm(mode);
    setFormError(null);
    setRoomName('');
    setCode('');
    setRoomEmoji(mode === 'group' ? '👨‍👩‍👧' : ROOM_EMOJIS[0]);
  };

  const submit = async () => {
    if (!user || !form) return;
    setFormError(null);
    if (form !== 'code') {
      const problem = validateRoomName(roomName);
      if (problem) return setFormError(problem);
    }
    setSaving(true);
    try {
      const id = form === 'code'
        ? await joinByCode(code)
        : await createRoom({ name: roomName, emoji: roomEmoji, userId: user.id, isPublic: form === 'room' });
      const wasGroup = form === 'group';
      setForm(null);
      // A new group opens on its info page, so adding people is the next step.
      router.push(wasGroup ? `/groupInfo/${id}?new=1` : `/chat/${id}`);
    } catch (e) {
      setFormError(friendlyChatError(e, form === 'code' ? 'Could not join that group.' : 'Could not create it. Try again.'));
    } finally {
      setSaving(false);
    }
  };

  if (!configured) {
    return (
      <SafeAreaView style={styles.safeArea} edges={['top']}>
        <View style={styles.center}>
          <Text style={styles.emptyEmoji}>🔌</Text>
          <Text style={styles.emptyText}>Community needs the Supabase backend. Add the keys to frontend/.env.</Text>
        </View>
      </SafeAreaView>
    );
  }

  const canSubmit = form === 'code' ? isValidInviteCode(code) : roomName.trim().length >= 2;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: tabBarHeight + 32 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.titleRow}>
          <Text style={styles.title} accessibilityRole="header">Community</Text>
          <HelpButton topic="community" />
        </View>
        <Text style={styles.sub}>Swap ideas, share home recipes, and let your people help you decide.</Text>

        <View style={styles.segment} accessibilityRole="tablist">
          {(['rooms', 'recipes'] as Section[]).map(s => (
            <TouchableOpacity
              key={s}
              style={[styles.segmentBtn, section === s && styles.segmentBtnActive]}
              onPress={() => setSection(s)}
              accessibilityRole="tab"
              accessibilityState={{ selected: section === s }}
              accessibilityLabel={s === 'rooms' ? `Chats${unread ? `, ${unread} unread` : ''}` : 'Home recipes'}
            >
              <Text style={[styles.segmentText, section === s && styles.segmentTextActive]}>
                {s === 'rooms' ? '💬 Chats' : '🏠 Home recipes'}
              </Text>
              {s === 'rooms' && unread > 0 ? (
                <View style={styles.segBadge}><Text style={styles.badgeText}>{unreadBadge(unread)}</Text></View>
              ) : null}
            </TouchableOpacity>
          ))}
        </View>

        {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}

        {section === 'rooms' ? (
          <>
            {form ? (
              <View style={styles.formCard}>
                <Text style={styles.formTitle}>
                  {form === 'group' ? '🔒 New private group' : form === 'room' ? '💬 New open room' : '🔑 Join with a code'}
                </Text>
                <Text style={styles.formHint}>
                  {form === 'group'
                    ? 'Only people you add, or who have the group’s code, can see it or read it.'
                    : form === 'room'
                      ? 'Anyone on BiteWise can find and join an open room.'
                      : 'Ask someone in the group for its 8-character code.'}
                </Text>
                {form === 'code' ? (
                  <TextInput
                    style={[styles.input, styles.codeInput]}
                    value={code}
                    onChangeText={setCode}
                    placeholder="ABCD-1234"
                    placeholderTextColor={COLORS.inactiveGray}
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={12}
                    accessibilityLabel="Group invite code"
                    onSubmitEditing={() => canSubmit && submit()}
                  />
                ) : (
                  <>
                    <TextInput
                      style={styles.input}
                      value={roomName}
                      onChangeText={setRoomName}
                      placeholder={form === 'group' ? 'e.g. Apartment 4B dinners' : 'e.g. Meal prep Sundays'}
                      placeholderTextColor={COLORS.inactiveGray}
                      maxLength={ROOM_NAME_MAX}
                      accessibilityLabel={form === 'group' ? 'Group name' : 'Room name'}
                      onSubmitEditing={() => canSubmit && submit()}
                    />
                    <View style={styles.emojiRow}>
                      {ROOM_EMOJIS.map(e => (
                        <TouchableOpacity
                          key={e}
                          style={[styles.emojiBtn, roomEmoji === e && styles.emojiBtnActive]}
                          onPress={() => setRoomEmoji(e)}
                          accessibilityRole="button"
                          accessibilityLabel={`Icon ${e}`}
                          accessibilityState={{ selected: roomEmoji === e }}
                        >
                          <Text style={styles.emoji}>{e}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                )}
                {formError ? <Text style={styles.error} accessibilityLiveRegion="polite">{formError}</Text> : null}
                <View style={styles.formActions}>
                  <TouchableOpacity onPress={() => setForm(null)} accessibilityRole="button">
                    <Text style={styles.cancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.smallBtn, !canSubmit && { opacity: 0.5 }]}
                    onPress={submit}
                    disabled={saving || !canSubmit}
                    accessibilityRole="button"
                    accessibilityState={{ disabled: saving || !canSubmit, busy: saving }}
                  >
                    {saving ? <ActivityIndicator color={COLORS.darkNavy} /> : (
                      <Text style={styles.smallBtnText}>{form === 'code' ? 'Join' : 'Create'}</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <View style={styles.actionRow}>
                <ActionButton icon="lock" label="New group" onPress={() => openForm('group')} primary />
                <ActionButton icon="key" label="Join with a code" onPress={() => openForm('code')} />
                <ActionButton icon="plus" label="Open room" onPress={() => openForm('room')} />
              </View>
            )}

            {rooms === null && !error ? <ActivityIndicator color={COLORS.darkNavy} style={{ marginTop: 24 }} /> : null}

            {rooms ? (
              <>
                <Text style={styles.sectionLabel} accessibilityRole="header">YOUR PRIVATE GROUPS</Text>
                {sections.groups.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Text style={styles.emptyCardTitle}>🔒 Chat with just your people</Text>
                    <Text style={styles.emptyCardText}>
                      Make a group for roommates, family or your team to plan meals together. Nobody else can see it.
                    </Text>
                  </View>
                ) : (
                  sections.groups.map(room => <RoomCard key={room.id} room={room} onPress={() => router.push(`/chat/${room.id}`)} />)
                )}

                {sections.joined.length ? (
                  <Text style={styles.sectionLabel} accessibilityRole="header">ROOMS YOU’RE IN</Text>
                ) : null}
                {sections.joined.map(room => <RoomCard key={room.id} room={room} onPress={() => router.push(`/chat/${room.id}`)} />)}

                {sections.discover.length ? (
                  <Text style={styles.sectionLabel} accessibilityRole="header">DISCOVER ROOMS</Text>
                ) : null}
                {sections.discover.map(room => <RoomCard key={room.id} room={room} onPress={() => router.push(`/chat/${room.id}`)} />)}
              </>
            ) : null}
          </>
        ) : (
          <>
            <TouchableOpacity style={styles.shareBtn} onPress={() => router.push('/shareRecipe')} activeOpacity={0.9} accessibilityRole="button">
              <FontAwesome name="upload" size={15} color={COLORS.darkNavy} />
              <Text style={styles.shareBtnText}>Share your home recipe</Text>
            </TouchableOpacity>

            <MealTypePicker value={recipeMeal} onChange={setRecipeMeal} />
            <View style={styles.sortRow}>
              {(['popular', 'new'] as const).map(s => (
                <TouchableOpacity key={s} onPress={() => setSort(s)} accessibilityRole="button" accessibilityState={{ selected: sort === s }}>
                  <Text style={[styles.sortText, sort === s && styles.sortTextActive]}>
                    {s === 'popular' ? 'Most saved' : 'Newest'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {recipes === null && !error ? <ActivityIndicator color={COLORS.darkNavy} style={{ marginTop: 24 }} /> : null}
            {recipes?.length === 0 ? (
              <Text style={styles.emptyText}>
                No home {MEAL_INFO[recipeMeal].label.toLowerCase()} recipes yet — be the first to share one!
              </Text>
            ) : null}
            {recipes?.map(r => (
              <RecipeListCard key={r.id} recipe={r} onPress={() => router.push(`/recipe/${r.id}`)} />
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function ActionButton({ icon, label, onPress, primary = false }: {
  icon: React.ComponentProps<typeof FontAwesome>['name']; label: string; onPress: () => void; primary?: boolean;
}) {
  return (
    <TouchableOpacity
      style={[styles.actionBtn, primary && styles.actionBtnPrimary]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <FontAwesome name={icon} size={13} color={primary ? COLORS.cardWhite : COLORS.darkNavy} />
      <Text style={[styles.actionBtnText, primary && { color: COLORS.cardWhite }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function RoomCard({ room, onPress }: { room: ChatRoom; onPress: () => void }) {
  const badge = unreadBadge(room.unreadCount);
  const meal = room.mealType ? ` · ${MEAL_INFO[room.mealType].emoji} ${MEAL_INFO[room.mealType].label}` : '';
  const a11y = [
    room.name,
    room.isPublic ? 'open room' : 'private group',
    `${room.memberCount} members`,
    badge ? `${room.unreadCount} unread` : '',
    room.joined ? '' : 'not joined',
  ].filter(Boolean).join(', ');
  return (
    <TouchableOpacity style={styles.roomCard} onPress={onPress} activeOpacity={0.85} accessibilityRole="button" accessibilityLabel={a11y}>
      <View>
        <Text style={styles.roomEmoji}>{room.emoji}</Text>
        {!room.isPublic ? (
          <View style={styles.lockDot}><FontAwesome name="lock" size={9} color={COLORS.cardWhite} /></View>
        ) : null}
      </View>
      <View style={styles.flex1}>
        <View style={styles.roomTop}>
          <Text style={[styles.roomName, badge ? { fontWeight: '800' } : null]} numberOfLines={1}>{room.name}</Text>
          {room.joined && room.lastMessageAt ? <Text style={styles.roomTime}>{relativeTime(room.lastMessageAt)}</Text> : null}
        </View>
        {room.joined && room.lastMessagePreview ? (
          <Text style={[styles.roomDesc, badge ? styles.roomDescUnread : null]} numberOfLines={1}>{room.lastMessagePreview}</Text>
        ) : room.description ? (
          <Text style={styles.roomDesc} numberOfLines={2}>{room.description}</Text>
        ) : null}
        <Text style={styles.roomMeta}>{memberLine(room.memberCount, room.isPublic, room.maxMembers)}{meal}</Text>
      </View>
      {badge ? (
        <View style={styles.badge}><Text style={styles.badgeText}>{badge}</Text></View>
      ) : room.joined ? null : (
        <FontAwesome name="chevron-right" size={13} color={COLORS.inactiveGray} />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.background },
  scroll: { paddingHorizontal: 20, paddingTop: 16 },
  flex1: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 10 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 28, fontWeight: '700', color: COLORS.darkNavy },
  sub: { fontSize: 14, color: COLORS.textMuted, marginTop: 4, marginBottom: 16, lineHeight: 20 },
  error: { color: COLORS.redText, marginBottom: 10, fontSize: 13, lineHeight: 18 },
  segment: { flexDirection: 'row', backgroundColor: COLORS.blueSoft, borderRadius: 14, padding: 4, marginBottom: 16 },
  segmentBtn: { flex: 1, flexDirection: 'row', gap: 6, justifyContent: 'center', paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  segmentBtnActive: { backgroundColor: COLORS.cardWhite },
  segmentText: { fontSize: 14, fontWeight: '600', color: COLORS.textMuted },
  segmentTextActive: { color: COLORS.darkNavy },
  segBadge: { backgroundColor: COLORS.redText, borderRadius: 9, minWidth: 18, height: 18, paddingHorizontal: 5, alignItems: 'center', justifyContent: 'center' },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 6 },
  actionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 40,
    paddingVertical: 8, paddingHorizontal: 13, borderRadius: 12,
    backgroundColor: COLORS.cardWhite, borderWidth: 1, borderColor: COLORS.borderLight,
  },
  actionBtnPrimary: { backgroundColor: COLORS.darkNavy, borderColor: COLORS.darkNavy },
  actionBtnText: { fontSize: 14, fontWeight: '700', color: COLORS.darkNavy },
  sectionLabel: { fontSize: 12, fontWeight: '700', letterSpacing: 0.8, color: COLORS.textMuted, marginTop: 18, marginBottom: 8 },
  emptyCard: { backgroundColor: COLORS.lightYellow, borderRadius: 16, padding: 14, gap: 4 },
  emptyCardTitle: { fontSize: 15, fontWeight: '700', color: COLORS.darkNavy },
  emptyCardText: { fontSize: 13, color: COLORS.textDark, lineHeight: 19 },
  roomCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: COLORS.cardWhite, borderRadius: 16, borderWidth: 1, borderColor: COLORS.borderLight,
    padding: 14, marginBottom: 10,
  },
  roomEmoji: { fontSize: 30 },
  lockDot: {
    position: 'absolute', right: -4, bottom: -2, width: 17, height: 17, borderRadius: 9,
    backgroundColor: COLORS.darkNavy, alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: COLORS.cardWhite,
  },
  roomTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  roomName: { flex: 1, fontSize: 16, fontWeight: '700', color: COLORS.textDark },
  roomTime: { fontSize: 12, color: COLORS.textMuted },
  roomDesc: { fontSize: 13, color: COLORS.textMuted, marginTop: 2 },
  roomDescUnread: { color: COLORS.textDark, fontWeight: '600' },
  roomMeta: { fontSize: 12, color: COLORS.textMuted, marginTop: 4 },
  badge: { backgroundColor: COLORS.redText, borderRadius: 11, minWidth: 22, height: 22, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: COLORS.cardWhite, fontSize: 11, fontWeight: '800' },
  formCard: {
    backgroundColor: COLORS.cardWhite, borderRadius: 16, borderWidth: 1, borderColor: COLORS.borderLight,
    padding: 14, marginBottom: 6, gap: 10,
  },
  formTitle: { fontSize: 16, fontWeight: '700', color: COLORS.darkNavy },
  formHint: { fontSize: 13, color: COLORS.textMuted, lineHeight: 18, marginTop: -4 },
  input: {
    backgroundColor: COLORS.background, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10,
    fontSize: 15, color: COLORS.textDark,
  },
  codeInput: { fontSize: 20, letterSpacing: 3, fontWeight: '700', textAlign: 'center' },
  emojiRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  emojiBtn: { padding: 6, borderRadius: 10 },
  emojiBtnActive: { backgroundColor: COLORS.lightYellow },
  emoji: { fontSize: 22 },
  formActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 16 },
  cancelText: { color: COLORS.textMuted, fontWeight: '600', padding: 6 },
  smallBtn: {
    backgroundColor: COLORS.goldYellow, borderRadius: 12, paddingVertical: 10, paddingHorizontal: 18,
    minWidth: 84, minHeight: 40, alignItems: 'center', justifyContent: 'center',
  },
  smallBtnText: { fontWeight: '700', color: COLORS.darkNavy },
  shareBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
    backgroundColor: COLORS.goldYellow, borderRadius: 14, paddingVertical: 13, marginBottom: 14,
  },
  shareBtnText: { fontSize: 15, fontWeight: '700', color: COLORS.darkNavy },
  sortRow: { flexDirection: 'row', gap: 16, marginVertical: 12 },
  sortText: { fontSize: 14, fontWeight: '600', color: COLORS.textMuted },
  sortTextActive: { color: COLORS.darkNavy, textDecorationLine: 'underline' },
  emptyEmoji: { fontSize: 44 },
  emptyText: { fontSize: 14, color: COLORS.textMuted, textAlign: 'center', lineHeight: 20, marginTop: 10 },
});
