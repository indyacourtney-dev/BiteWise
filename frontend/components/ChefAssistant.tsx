import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import {
  usePathname,
  useRouter,
  useSitemap,
  type Href,
} from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useAuth } from '@/context/AuthContext';
import { useApp } from '@/context/AppContext';
import { useAccessibility } from '@/hooks/useAccessibility';
import { COLORS } from '@/constants/Colors';
import {
  answerChefQuestion,
  chefTopicsForScreen,
  findChefAIRoute,
  type ChefResponse,
  type ChefTopic,
} from '@/utils/chefHelp';

type ChefMessage = {
  id: number;
  question: string;
  response: ChefResponse;
};

// A small chef drawn with native shapes; no image download is needed.
function ChibiChef() {
  return (
    <View
      style={styles.chef}
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.coat} />
      <View style={styles.neckerchief} />

      <View style={[styles.ear, { left: 5 }]} />
      <View style={[styles.ear, { right: 5 }]} />
      <View style={styles.face} />

      <View style={[styles.eye, { left: 15 }]} />
      <View style={[styles.eye, { right: 15 }]} />
      <View style={[styles.blush, { left: 12 }]} />
      <View style={[styles.blush, { right: 12 }]} />
      <View style={styles.smile} />

      <View style={[styles.hatPuff, { left: 7, top: 5 }]} />
      <View style={[styles.hatPuff, { right: 7, top: 5 }]} />
      <View style={[styles.hatPuff, { left: 15, top: 1 }]} />
      <View style={styles.hatBand} />
    </View>
  );
}

export default function ChefAssistant() {
  const pathname = usePathname();
  const router = useRouter();
  const sitemap = useSitemap();
  const insets = useSafeAreaInsets();
  const a11y = useAccessibility();

  const { user, initializing } = useAuth();
  const {
    hydrated,
    hasOnboarded,
    birthDate,
    birthDateChecked,
    mealType,
  } = useApp();

  const [open, setOpen] = useState(false);
  const [showQuestions, setShowQuestions] = useState(false);
  const [draft, setDraft] = useState('');
  const [messages, setMessages] = useState<ChefMessage[]>([]);

  const nextMessageId = useRef(0);
  const bob = useRef(new Animated.Value(0)).current;

  const screen = pathname.includes('/recipe/')
    ? 'recipe'
    : pathname.split('/').filter(Boolean).pop() ?? '';

  const aiRoute = findChefAIRoute(sitemap);

  const hidden =
    !user ||
    initializing ||
    !hydrated ||
    !hasOnboarded ||
    (birthDateChecked && !birthDate) ||
    ['/auth', '/onboarding', '/ageCheck', '/tour'].some(
      path =>
        pathname === path ||
        pathname.startsWith(path + '/')
    );

  // Gently move the chef while idle; respect reduced-motion settings.
  useEffect(() => {
    if (hidden || open || a11y.reduceMotion) {
      bob.setValue(0);
      return;
    }

    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(bob, {
          toValue: 1,
          duration: 1000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        }),
        Animated.timing(bob, {
          toValue: 0,
          duration: 1000,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: Platform.OS !== 'web',
          isInteraction: false,
        }),
        Animated.delay(1800),
      ])
    );

    animation.start();

    return () => {
      animation.stop();
      bob.setValue(0);
    };
  }, [hidden, open, a11y.reduceMotion, bob]);

  // Conversations remain local and reset when the account changes.
  useEffect(() => {
    setOpen(false);
    setShowQuestions(false);
    setMessages([]);
    setDraft('');
  }, [user?.id]);

  if (hidden) return null;

  const goTo = (route: string) => {
    setOpen(false);
    setShowQuestions(false);

    const target =
      aiRoute && route === aiRoute
        ? `${route}?meal=${encodeURIComponent(mealType)}`
        : route;

    router.push(target as Href);
  };

  const addMessage = (
    question: string,
    response: ChefResponse
  ) => {
    const message = {
      id: ++nextMessageId.current,
      question,
      response,
    };

    setMessages(previous => [...previous, message].slice(-15));
    setDraft('');
    setShowQuestions(false);
  };

  const sendQuestion = () => {
    const question = draft.trim();
    if (!question) return;

    addMessage(
      question,
      answerChefQuestion(question, screen, aiRoute)
    );
  };

  const chooseTopic = (topic: ChefTopic) => {
    addMessage(topic.question, {
      answer: topic.answer,
      options: [topic],
    });
  };

  const latestMessage = messages[messages.length - 1];

  return (
    <>
      {/* The invisible touch target stays still while the chef moves. */}
      <TouchableOpacity
        style={[
          styles.floating,
          { bottom: insets.bottom + 76 },
        ]}
        activeOpacity={0.85}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Open BiteWise chef assistant"
      >
        <Animated.View
          style={{
            transform: [
              {
                translateY: bob.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, -5],
                }),
              },
              {
                rotate: bob.interpolate({
                  inputRange: [0, 1],
                  outputRange: ['-3deg', '3deg'],
                }),
              },
            ],
          }}
        >
          <ChibiChef />
        </Animated.View>
      </TouchableOpacity>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.overlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setOpen(false)}
            accessibilityLabel="Close chef assistant"
          />

          <View
            style={[
              styles.panel,
              { marginBottom: insets.bottom + 16 },
            ]}
          >
            <View style={styles.header}>
              <View style={styles.smallChef}>
                <ChibiChef />
              </View>

              <View style={styles.headerText}>
                <Text style={styles.title}>BiteWise Chef</Text>
                <Text style={styles.subtitle}>
                  A little help finding your next bite
                </Text>
              </View>

              {messages.length > 0 && (
                <TouchableOpacity
                  style={styles.iconButton}
                  onPress={() => {
                    setMessages([]);
                    setDraft('');
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Clear conversation"
                >
                  <FontAwesome
                    name="refresh"
                    size={15}
                    color={COLORS.darkNavy}
                  />
                </TouchableOpacity>
              )}

              <TouchableOpacity
                style={styles.iconButton}
                onPress={() => setOpen(false)}
                accessibilityRole="button"
                accessibilityLabel="Close chef assistant"
              >
                <FontAwesome
                  name="times"
                  size={17}
                  color={COLORS.darkNavy}
                />
              </TouchableOpacity>
            </View>

            {/* Only the chat area scrolls; the input stays visible. */}
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
            >
              {showQuestions ? (
                chefTopicsForScreen(screen, aiRoute).map(topic => (
                  <TouchableOpacity
                    key={topic.id}
                    style={styles.topic}
                    onPress={() => chooseTopic(topic)}
                    accessibilityRole="button"
                  >
                    <Text style={styles.topicText}>
                      {topic.question}
                    </Text>
                    <FontAwesome
                      name="chevron-right"
                      size={10}
                      color={COLORS.textMuted}
                    />
                  </TouchableOpacity>
                ))
              ) : messages.length === 0 ? (
                <Text style={styles.welcome}>
                  Hey! Need a hand? Ask about BiteWise or
                  choose a quick question below.
                </Text>
              ) : (
                [...messages].reverse().map(message => (
                  <View
                    key={message.id}
                    style={styles.exchange}
                  >
                    <Text style={styles.userMessage}>
                      {message.question}
                    </Text>

                    <Text
                      style={styles.message}
                      accessibilityLiveRegion={
                        message.id === latestMessage?.id
                          ? 'polite'
                          : 'none'
                      }
                    >
                      {message.response.answer}
                    </Text>

                    {message.response.options
                      .filter(option => option.route)
                      .map(option => (
                        <TouchableOpacity
                          key={option.id}
                          style={styles.action}
                          onPress={() => goTo(option.route!)}
                          accessibilityRole="button"
                        >
                          <Text style={styles.actionText}>
                            {option.action ?? 'Go there'} →
                          </Text>
                        </TouchableOpacity>
                      ))}
                  </View>
                ))
              )}
            </ScrollView>

            {/* Suggested questions stay hidden until requested. */}
            <TouchableOpacity
              style={styles.dropdown}
              onPress={() => setShowQuestions(value => !value)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showQuestions }}
              accessibilityLabel="Quick questions"
            >
              <Text style={styles.dropdownText}>
                {showQuestions ? 'Back to chat' : 'Quick questions'}
              </Text>
              <FontAwesome
                name={showQuestions ? 'chevron-up' : 'chevron-down'}
                size={11}
                color={COLORS.textMuted}
              />
            </TouchableOpacity>

            <View style={styles.inputRow}>
              <TextInput
                value={draft}
                onChangeText={setDraft}
                style={styles.input}
                placeholder="Ask the chef…"
                placeholderTextColor={COLORS.textMuted}
                accessibilityLabel="Question for the chef"
                maxLength={500}
                returnKeyType="send"
                onSubmitEditing={sendQuestion}
              />

              <TouchableOpacity
                style={[
                  styles.send,
                  !draft.trim() && styles.disabled,
                ]}
                onPress={sendQuestion}
                disabled={!draft.trim()}
                accessibilityRole="button"
                accessibilityLabel="Send question"
              >
                <FontAwesome
                  name="send"
                  size={16}
                  color={COLORS.cardWhite}
                />
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  floating: {
    position: 'absolute',
    right: 16,
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: COLORS.goldYellow,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: COLORS.cardWhite,
    elevation: 7,
    zIndex: 100,
  },

  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    backgroundColor: 'rgba(0,0,0,0.18)',
  },
  panel: {
    width: '100%',
    maxWidth: 380,
    height: 340,
    maxHeight: '55%',
    borderRadius: 20,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    overflow: 'hidden',
  },
  header: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.lightYellow,
  },
  smallChef: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ scale: 0.75 }],
  },
  headerText: { flex: 1 },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.darkNavy,
  },
  subtitle: {
    fontSize: 10,
    marginTop: 3,
    color: COLORS.textMuted,
  },
  iconButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: { flex: 1 },
  content: { padding: 12 },
  welcome: {
    fontSize: 14,
    lineHeight: 21,
    color: COLORS.darkNavy,
    paddingVertical: 6,
  },
  exchange: { marginBottom: 14 },
  userMessage: {
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.darkNavy,
    backgroundColor: COLORS.lightYellow,
    padding: 10,
    borderRadius: 12,
    alignSelf: 'flex-end',
    maxWidth: '92%',
    marginBottom: 7,
  },
  message: {
    fontSize: 13,
    lineHeight: 20,
    color: COLORS.darkNavy,
    backgroundColor: COLORS.cardWhite,
    padding: 11,
    borderRadius: 12,
    marginBottom: 7,
  },
  action: {
    backgroundColor: COLORS.darkNavy,
    padding: 11,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 5,
    minHeight: 44,
  },
  actionText: {
    color: COLORS.cardWhite,
    fontSize: 13,
    fontWeight: '700',
  },
  topic: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.cardWhite,
    padding: 11,
    borderRadius: 10,
    marginBottom: 6,
    minHeight: 44,
  },
  topicText: {
    flex: 1,
    fontSize: 13,
    color: COLORS.darkNavy,
    fontWeight: '600',
  },
  dropdown: {
    minHeight: 44,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderColor: COLORS.borderLight,
  },
  dropdownText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingBottom: 10,
  },
  input: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    backgroundColor: COLORS.cardWhite,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.borderLight,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: COLORS.darkNavy,
    fontSize: 13,
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: COLORS.darkNavy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: { opacity: 0.4 },

  // Chibi chef: hat, face, coat, and red neckerchief.
  chef: { width: 48, height: 48 },
  coat: {
    position: 'absolute',
    top: 34,
    left: 10,
    width: 28,
    height: 12,
    borderRadius: 8,
    backgroundColor: '#FFFDF7',
    borderWidth: 1,
    borderColor: '#CAD2DA',
  },
  neckerchief: {
    position: 'absolute',
    top: 36,
    left: 20,
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: '#C84B52',
    transform: [{ rotate: '45deg' }],
  },
  ear: {
    position: 'absolute',
    top: 23,
    width: 8,
    height: 9,
    borderRadius: 5,
    backgroundColor: '#BC805A',
  },
  face: {
    position: 'absolute',
    top: 15,
    left: 8,
    width: 32,
    height: 25,
    borderRadius: 13,
    backgroundColor: '#CE946C',
  },
  eye: {
    position: 'absolute',
    top: 25,
    width: 4,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#302A2A',
  },
  blush: {
    position: 'absolute',
    top: 31,
    width: 6,
    height: 3,
    borderRadius: 3,
    backgroundColor: '#EDAB96',
  },
  smile: {
    position: 'absolute',
    top: 31,
    left: 21,
    width: 6,
    height: 4,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
    backgroundColor: '#6D3E35',
  },
  hatPuff: {
    position: 'absolute',
    width: 19,
    height: 18,
    borderRadius: 10,
    backgroundColor: '#FFFDF7',
    borderTopWidth: 1,
    borderColor: '#CAD2DA',
  },
  hatBand: {
    position: 'absolute',
    top: 15,
    left: 10,
    width: 28,
    height: 7,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
    backgroundColor: '#FFFDF7',
    borderBottomWidth: 1,
    borderColor: '#CAD2DA',
  },
});