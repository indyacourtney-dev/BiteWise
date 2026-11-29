import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import FontAwesome from '@expo/vector-icons/FontAwesome';

import { Card, Display, PrimaryButton, ScreenHeader, SecondaryButton, ui } from '@/components/ui';
import { getRecipeById } from '@/constants/recipes';
import VideoEmbed from '@/components/VideoEmbed';
import { COLORS } from '@/constants/Colors';
import { useAuth } from '@/context/AuthContext';
import { fetchRecipeById } from '@/lib/recipesApi';
import {
  clearFeaturedVideoTutorial,
  fetchVideoTutorialData,
  fetchVideoTutorialModerationQueue,
  moderateVideoTutorial,
  reportVideoTutorial,
  saveVideoTutorialRating,
  setFeaturedVideoTutorial,
  submitVideoTutorial,
  updateVideoTutorialReport,
  type ModerationVideo,
  type VideoTutorial,
  type VideoTutorialData,
  type VideoTutorialModerationQueue,
  type VideoTutorialReport,
} from '@/lib/videoTutorialsApi';
import { parseTutorialUrl } from '@/utils/videoTutorials';

const EMPTY_DATA: VideoTutorialData = { tutorials: [], featured: null };
const EMPTY_QUEUE: VideoTutorialModerationQueue = { videos: [], reports: [] };
const REPORT_REASONS: { key: VideoTutorialReport['reason']; label: string }[] = [
  { key: 'inappropriate', label: 'Inappropriate' },
  { key: 'irrelevant', label: 'Not about this recipe' },
  { key: 'unavailable', label: 'Unavailable' },
];

export default function VideoTutorialScreen() {
  const { recipeId } = useLocalSearchParams<{ recipeId: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.app_metadata?.role === 'admin';
  const [recipeName, setRecipeName] = useState('');
  const [data, setData] = useState(EMPTY_DATA);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [queue, setQueue] = useState(EMPTY_QUEUE);
  const [loading, setLoading] = useState(true);
  const [queueLoading, setQueueLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [submitVisible, setSubmitVisible] = useState(false);
  const [reportTarget, setReportTarget] = useState<VideoTutorial | null>(null);
  const [ratingTarget, setRatingTarget] = useState<VideoTutorial | null>(null);
  const [videoUrl, setVideoUrl] = useState('');
  const [videoTitle, setVideoTitle] = useState('');
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState('');
  const [reportReason, setReportReason] = useState<VideoTutorialReport['reason']>('unavailable');
  const [reportDetails, setReportDetails] = useState('');
  const [saving, setSaving] = useState(false);
  const [embedFailed, setEmbedFailed] = useState(false);

  useEffect(() => {
    const localRecipe = recipeId ? getRecipeById(recipeId) : undefined;
    setRecipeName(localRecipe?.name ?? '');
    if (!recipeId || localRecipe) return;

    let active = true;
    fetchRecipeById(recipeId)
      .then(recipe => {
        if (active) setRecipeName(recipe?.name ?? '');
      })
      .catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load recipe details.');
      });
    return () => {
      active = false;
    };
  }, [recipeId]);

  const load = useCallback(async () => {
    if (!recipeId) {
      setLoading(false);
      setError('This recipe link is incomplete.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const result = await fetchVideoTutorialData(recipeId);
      setData(result);
      setSelectedId(current => {
        if (current && result.tutorials.some(video => video.id === current)) return current;
        return result.featured?.id ?? result.tutorials[0]?.id ?? null;
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load video tutorials.');
    } finally {
      setLoading(false);
    }
  }, [recipeId]);

  const loadQueue = useCallback(async () => {
    setQueueLoading(true);
    setQueueError(null);
    try {
      setQueue(await fetchVideoTutorialModerationQueue(recipeId));
    } catch (reason) {
      setQueueError(reason instanceof Error ? reason.message : 'Could not load the moderation queue.');
    } finally {
      setQueueLoading(false);
    }
  }, [recipeId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (isAdmin) void loadQueue();
  }, [isAdmin, loadQueue]);

  const selected = useMemo(
    () => data.tutorials.find(video => video.id === selectedId) ?? data.featured,
    [data.featured, data.tutorials, selectedId],
  );
  const selectedEmbed = useMemo(() => {
    if (!selected) return null;
    try {
      return parseTutorialUrl(selected.url).embedUrl;
    } catch {
      return null;
    }
  }, [selected]);

  useEffect(() => {
    setEmbedFailed(false);
  }, [selected?.id]);

  const openOriginal = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not open the original video.');
    }
  };

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      await submitVideoTutorial(recipeId, videoUrl, videoTitle);
      setSubmitVisible(false);
      setVideoUrl('');
      setVideoTitle('');
      setNotice('Thanks! Your video was submitted for review and will appear after approval.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not submit this video.');
    } finally {
      setSaving(false);
    }
  };

  const openSubmit = () => {
    setError(null);
    setSubmitVisible(true);
  };

  const openReport = (video: VideoTutorial) => {
    setError(null);
    setReportTarget(video);
  };

  const saveRating = async () => {
    if (!ratingTarget || saving) return;
    setSaving(true);
    setError(null);
    try {
      await saveVideoTutorialRating(ratingTarget.id, rating, feedback);
      setRatingTarget(null);
      setRating(0);
      setFeedback('');
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your rating.');
    } finally {
      setSaving(false);
    }
  };

  const submitReport = async () => {
    if (!reportTarget || saving) return;
    setSaving(true);
    setError(null);
    try {
      await reportVideoTutorial(reportTarget.id, reportReason, reportDetails);
      setReportTarget(null);
      setReportDetails('');
      setNotice('Thanks. The video was reported for moderator review.');
      if (isAdmin) await loadQueue();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not report this video.');
    } finally {
      setSaving(false);
    }
  };

  const moderate = async (
    video: ModerationVideo,
    changes: Pick<ModerationVideo, 'status' | 'availability_status' | 'is_relevant'>,
  ) => {
    try {
      setError(null);
      await moderateVideoTutorial(video.id, changes);
      setNotice('Video moderation updated.');
      await Promise.all([load(), loadQueue()]);
    } catch (reason) {
      setQueueError(reason instanceof Error ? reason.message : 'Could not update video moderation.');
    }
  };

  const setFeatured = async (video: ModerationVideo) => {
    try {
      setQueueError(null);
      await setFeaturedVideoTutorial(video.recipe_id, video.id);
      setNotice('This video is now featured for its recipe.');
      await Promise.all([load(), loadQueue()]);
    } catch (reason) {
      setQueueError(reason instanceof Error ? reason.message : 'Could not feature this video.');
    }
  };

  const clearFeatured = async () => {
    try {
      setQueueError(null);
      await clearFeaturedVideoTutorial(recipeId);
      setNotice('Automatic featured-video selection is restored.');
      await Promise.all([load(), loadQueue()]);
    } catch (reason) {
      setQueueError(reason instanceof Error ? reason.message : 'Could not restore automatic selection.');
    }
  };

  const handleReport = async (report: VideoTutorialReport, status: VideoTutorialReport['status']) => {
    try {
      setQueueError(null);
      await updateVideoTutorialReport(report.id, status);
      await loadQueue();
    } catch (reason) {
      setQueueError(reason instanceof Error ? reason.message : 'Could not update the report.');
    }
  };

  const removeReportedVideo = async (video: ModerationVideo, report: VideoTutorialReport) => {
    try {
      setQueueError(null);
      await moderateVideoTutorial(video.id, {
        status: 'removed',
        availability_status: 'unavailable',
        is_relevant: false,
      });
      await updateVideoTutorialReport(report.id, 'reviewed');
      await Promise.all([load(), loadQueue()]);
    } catch (reason) {
      setQueueError(reason instanceof Error ? reason.message : 'Could not remove the reported video.');
    }
  };

  const videosById = useMemo(() => new Map(queue.videos.map(video => [video.id, video])), [queue.videos]);

  return (
    <SafeAreaView style={ui.screen} edges={['top']}>
      <ScreenHeader
        kicker="BiteWise community"
        title="Video tutorials"
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
      />
      <ScrollView contentContainerStyle={[ui.pad, styles.content]} showsVerticalScrollIndicator={false}>
        {recipeName ? <Text style={styles.recipeHeading}>{recipeName}</Text> : null}
        <Card tone="yellow" style={styles.disclaimer}>
          <FontAwesome name="info-circle" size={17} color={COLORS.darkGold} />
          <Text style={styles.disclaimerText}>
            Community videos are made by other creators. Their ingredients, measurements, and instructions may differ from BiteWise’s official recipe. Check the recipe details and your dietary needs before cooking.
          </Text>
        </Card>

        {notice ? <Text style={styles.notice}>{notice}</Text> : null}
        {error ? <Text style={styles.error}>{error}</Text> : null}

        {loading ? (
          <View style={styles.loading}>
            <ActivityIndicator color={COLORS.darkNavy} />
            <Text style={styles.muted}>Finding the featured tutorial…</Text>
          </View>
        ) : (
          <>
            {selected ? (
              <>
                <View style={styles.sectionHeading}>
                  <Display size={21}>{selected.id === data.featured?.id ? 'Featured tutorial' : 'Video tutorial'}</Display>
                  {selected.id === data.featured?.id ? <Text style={styles.featuredLabel}>TOP COMMUNITY PICK</Text> : null}
                </View>
                <Card style={styles.videoCard}>
                  {selectedEmbed && !embedFailed ? (
                    <VideoEmbed
                      uri={selectedEmbed}
                      title={selected.title || 'Community cooking tutorial'}
                      onError={() => setEmbedFailed(true)}
                    />
                  ) : (
                    <View style={styles.nativePlayer}>
                      <FontAwesome name="youtube-play" size={42} color={COLORS.redAccent} />
                      <Text style={styles.nativePlayerText}>
                        {selectedEmbed
                          ? 'The video could not be embedded. Open it on the original platform instead.'
                          : 'This link can’t be embedded here, but you can open it on its original platform.'}
                      </Text>
                    </View>
                  )}
                  {selected.title ? <Text style={styles.videoTitle}>{selected.title}</Text> : null}
                  <Text style={styles.videoMeta}>
                    {selected.platform === 'youtube' ? 'YouTube' : 'TikTok'} · {selected.averageRating.toFixed(1)} ★ · {selected.ratingCount} {selected.ratingCount === 1 ? 'rating' : 'ratings'}
                  </Text>
                  <SecondaryButton label={`Open on ${selected.platform === 'youtube' ? 'YouTube' : 'TikTok'}`} icon="external-link" onPress={() => void openOriginal(selected.url)} />
                  {!selected.isOwn ? (
                    <View style={styles.actionRow}>
                      <SecondaryButton
                        label={selected.ownRating ? 'Update your rating' : 'Rate this video'}
                        icon="star"
                        onPress={() => {
                          setError(null);
                          setRating(selected.ownRating?.rating ?? 0);
                          setFeedback(selected.ownRating?.comment ?? '');
                          setRatingTarget(selected);
                        }}
                        style={styles.flexButton}
                      />
                      <TouchableOpacity
                        style={styles.reportButton}
                        onPress={() => openReport(selected)}
                        accessibilityRole="button"
                      >
                        <Text style={styles.reportText}>Report</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <Text style={styles.muted}>You submitted this tutorial, so you can’t rate your own video.</Text>
                  )}
                </Card>

                {selected.ratings.filter(item => item.comment).length > 0 ? (
                  <View style={styles.feedbackSection}>
                    <Text style={styles.subheading}>Community feedback</Text>
                    {selected.ratings.filter(item => item.comment).map(item => (
                      <Card key={`${selected.id}-${item.userId}`} style={styles.feedbackCard}>
                        <View style={styles.feedbackHeader}>
                          <Text style={styles.feedbackAuthor}>{item.userId === user?.id ? 'You' : item.authorName || 'BiteWise cook'}</Text>
                          <Text style={styles.feedbackStars}>{'★'.repeat(item.rating)}</Text>
                        </View>
                        <Text style={styles.feedbackText}>{item.comment}</Text>
                      </Card>
                    ))}
                  </View>
                ) : null}
              </>
            ) : (
              <Card style={styles.emptyCard}>
                <Text style={styles.emptyEmoji}>🎥</Text>
                <Display size={20}>No video tutorial yet</Display>
                <Text style={styles.muted}>
                  There isn’t an approved, available video for this recipe yet. You can still follow the BiteWise recipe below.
                </Text>
              </Card>
            )}

            {data.tutorials.length > 1 ? (
              <View style={styles.otherVideos}>
                <Display size={20}>More approved videos</Display>
                {data.tutorials.filter(video => video.id !== selected?.id).map(video => (
                  <TouchableOpacity
                    key={video.id}
                    style={styles.videoRow}
                    onPress={() => setSelectedId(video.id)}
                    accessibilityRole="button"
                  >
                    <FontAwesome name="play-circle" size={23} color={COLORS.darkNavy} />
                    <View style={styles.flex}>
                      <Text style={styles.videoRowTitle}>{video.title || `${video.platform === 'youtube' ? 'YouTube' : 'TikTok'} tutorial`}</Text>
                      <Text style={styles.videoMeta}>{video.averageRating.toFixed(1)} ★ · {video.ratingCount} ratings</Text>
                    </View>
                    {video.id === data.featured?.id ? <Text style={styles.featuredLabel}>FEATURED</Text> : null}
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            <SecondaryButton
              label="Submit a video tutorial"
              icon="plus"
              onPress={openSubmit}
              style={styles.submitButton}
            />
          </>
        )}

        {isAdmin ? (
          <View style={styles.adminSection}>
            <View style={styles.adminHeading}>
              <Display size={20}>Video moderation</Display>
              <TouchableOpacity onPress={() => void loadQueue()} accessibilityRole="button">
                <FontAwesome name="refresh" size={17} color={COLORS.darkNavy} />
              </TouchableOpacity>
            </View>
            {queueError ? <Text style={styles.error}>{queueError}</Text> : null}
            {queueLoading ? <ActivityIndicator color={COLORS.darkNavy} /> : null}
            {queue.videos.filter(video => video.status === 'pending').map(video => (
              <Card key={video.id} style={styles.moderationCard}>
                <Text style={styles.videoTitle}>{video.title || video.url}</Text>
                <Text style={styles.videoMeta}>Recipe {video.recipe_id} · submitted by {video.submitted_by.slice(0, 8)}</Text>
                <SecondaryButton label="Open submitted link" icon="external-link" onPress={() => { void openOriginal(video.url); }} />
                <View style={styles.actionRow}>
                  <SecondaryButton
                    label="Approve"
                    icon="check"
                    onPress={() => void moderate(video, { status: 'approved', availability_status: 'available', is_relevant: true })}
                    style={styles.flexButton}
                  />
                  <SecondaryButton
                    label="Reject"
                    icon="times"
                    onPress={() => void moderate(video, { status: 'rejected', availability_status: 'unknown', is_relevant: false })}
                    style={styles.flexButton}
                  />
                </View>
              </Card>
            ))}
            {queue.videos.filter(video => video.recipe_id === recipeId && video.status === 'approved').map(video => (
              <Card key={`approved-${video.id}`} style={styles.moderationCard}>
                <Text style={styles.videoTitle}>{video.title || video.url}</Text>
                <View style={styles.actionRow}>
                  <SecondaryButton
                    label={video.availability_status === 'available' ? 'Mark unavailable' : 'Mark available'}
                    onPress={() => void moderate(video, {
                      status: 'approved',
                      availability_status: video.availability_status === 'available' ? 'unavailable' : 'available',
                      is_relevant: video.is_relevant,
                    })}
                    style={styles.flexButton}
                  />
                  <SecondaryButton
                    label="Feature"
                    icon="star"
                    onPress={() => void setFeatured(video)}
                    disabled={video.availability_status !== 'available' || !video.is_relevant}
                    style={styles.flexButton}
                  />
                </View>
                <SecondaryButton
                  label="Remove video"
                  icon="trash"
                  onPress={() => void moderate(video, { status: 'removed', availability_status: 'unavailable', is_relevant: false })}
                />
              </Card>
            ))}
            {queue.reports.map(report => {
              const video = videosById.get(report.video_id);
              return (
                <Card key={report.id} style={styles.moderationCard}>
                  <Text style={styles.videoTitle}>Report: {report.reason}</Text>
                  {report.details ? <Text style={styles.muted}>{report.details}</Text> : null}
                  {video ? <Text style={styles.videoMeta}>{video.title || video.url}</Text> : null}
                  <View style={styles.actionRow}>
                    {video ? (
                      <SecondaryButton
                        label="Remove video"
                        onPress={() => void removeReportedVideo(video, report)}
                        style={styles.flexButton}
                      />
                    ) : null}
                    <SecondaryButton label="Dismiss" onPress={() => void handleReport(report, 'dismissed')} style={styles.flexButton} />
                  </View>
                </Card>
              );
            })}
            <SecondaryButton label="Restore automatic featured pick" icon="refresh" onPress={() => void clearFeatured()} />
          </View>
        ) : null}
      </ScrollView>

      <Modal visible={submitVisible} transparent animationType="slide" onRequestClose={() => setSubmitVisible(false)}>
        <KeyboardAvoidingView
          style={styles.modalKeyboardAvoiding}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.modalBackdrop}>
            <ScrollView
              style={styles.modalScrollView}
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.modalCard}>
                <Text style={styles.modalTitle}>Submit a video tutorial</Text>
                <Text style={styles.muted}>YouTube Shorts, YouTube videos, and TikTok links are accepted. Submissions are reviewed before they appear.</Text>
                <TextInput
                  style={styles.input}
                  value={videoUrl}
                  onChangeText={setVideoUrl}
                  placeholder="Paste a YouTube or TikTok URL"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  accessibilityLabel="Video URL"
                />
                <TextInput
                  style={styles.input}
                  value={videoTitle}
                  onChangeText={setVideoTitle}
                  placeholder="Short title (optional)"
                  maxLength={120}
                  accessibilityLabel="Video title"
                />
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <PrimaryButton label="Submit for approval" onPress={() => void submit()} busy={saving} />
                <SecondaryButton label="Cancel" onPress={() => setSubmitVisible(false)} disabled={saving} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={Boolean(ratingTarget)} transparent animationType="slide" onRequestClose={() => setRatingTarget(null)}>
        <KeyboardAvoidingView
          style={styles.modalKeyboardAvoiding}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <View style={styles.modalBackdrop}>
            <ScrollView
              style={styles.modalScrollView}
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.modalCard}>
                <Text style={styles.modalTitle}>{ratingTarget?.ownRating ? 'Update your video rating' : 'Rate this video'}</Text>
                <View style={styles.stars}>
                  {[1, 2, 3, 4, 5].map(value => (
                    <TouchableOpacity
                      key={value}
                      onPress={() => setRating(value)}
                      accessibilityRole="button"
                      accessibilityLabel={`${value} stars`}
                    >
                      <FontAwesome name={value <= rating ? 'star' : 'star-o'} size={31} color={COLORS.darkGold} />
                    </TouchableOpacity>
                  ))}
                </View>
                <TextInput
                  style={[styles.input, styles.multiline]}
                  value={feedback}
                  onChangeText={setFeedback}
                  placeholder="Share written feedback (optional)"
                  maxLength={300}
                  multiline
                  returnKeyType="done"
                  submitBehavior="blurAndSubmit"
                  textAlignVertical="top"
                  accessibilityLabel="Written video feedback"
                />
                {error ? <Text style={styles.error}>{error}</Text> : null}
                <PrimaryButton label="Save rating" onPress={() => void saveRating()} busy={saving} />
                <SecondaryButton label="Cancel" onPress={() => setRatingTarget(null)} disabled={saving} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={Boolean(reportTarget)} transparent animationType="slide" onRequestClose={() => setReportTarget(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Report this video</Text>
            <Text style={styles.muted}>Reports are reviewed by BiteWise moderators.</Text>
            <View style={styles.reasons}>
              {REPORT_REASONS.map(reason => (
                <TouchableOpacity
                  key={reason.key}
                  style={[styles.reason, reportReason === reason.key && styles.reasonSelected]}
                  onPress={() => setReportReason(reason.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: reportReason === reason.key }}
                >
                  <Text style={[styles.reasonText, reportReason === reason.key && styles.reasonTextSelected]}>{reason.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TextInput
              style={[styles.input, styles.multiline]}
              value={reportDetails}
              onChangeText={setReportDetails}
              placeholder="Additional details (optional)"
              maxLength={300}
              multiline
              textAlignVertical="top"
              accessibilityLabel="Report details"
            />
            {error ? <Text style={styles.error}>{error}</Text> : null}
            <PrimaryButton label="Send report" onPress={() => void submitReport()} busy={saving} />
            <SecondaryButton label="Cancel" onPress={() => setReportTarget(null)} disabled={saving} />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 36, gap: 16 },
  disclaimer: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  disclaimerText: { flex: 1, color: COLORS.textDark, fontSize: 13, lineHeight: 19 },
  notice: { color: COLORS.green, fontWeight: '700', fontSize: 13 },
  error: { color: COLORS.redAccent, fontSize: 13, lineHeight: 19 },
  loading: { minHeight: 180, alignItems: 'center', justifyContent: 'center', gap: 10 },
  muted: { color: COLORS.textMuted, fontSize: 13, lineHeight: 19 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  featuredLabel: { color: COLORS.darkGold, fontSize: 10, fontWeight: '800', letterSpacing: 0.6 },
  videoCard: { gap: 12 },
  nativePlayer: { minHeight: 210, alignItems: 'center', justifyContent: 'center', padding: 22, gap: 12, backgroundColor: '#F6F4F0', borderRadius: 12 },
  nativePlayerText: { color: COLORS.textMuted, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  videoTitle: { color: COLORS.darkNavy, fontWeight: '700', fontSize: 15 },
  videoMeta: { color: COLORS.textMuted, fontSize: 12 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  flexButton: { flex: 1 },
  reportButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
  reportText: { color: COLORS.redText, fontWeight: '700', fontSize: 13 },
  recipeHeading: { color: COLORS.darkNavy, fontSize: 24, lineHeight: 30, fontWeight: '700' },
  emptyCard: { alignItems: 'flex-start', gap: 12, paddingHorizontal: 20, paddingVertical: 24 },
  emptyEmoji: { fontSize: 40 },
  otherVideos: { gap: 10 },
  videoRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 14, backgroundColor: COLORS.cardWhite, borderWidth: 1, borderColor: COLORS.borderLight },
  flex: { flex: 1, gap: 3 },
  videoRowTitle: { color: COLORS.darkNavy, fontSize: 14, fontWeight: '700' },
  submitButton: { marginTop: 2 },
  feedbackSection: { gap: 10 },
  subheading: { fontWeight: '700', fontSize: 16, color: COLORS.darkNavy },
  feedbackCard: { gap: 6, padding: 14 },
  feedbackHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  feedbackAuthor: { color: COLORS.darkNavy, fontWeight: '700', fontSize: 13 },
  feedbackStars: { color: COLORS.darkGold, fontSize: 13 },
  feedbackText: { color: COLORS.textDark, fontSize: 14, lineHeight: 20, textAlign: 'left' },
  adminSection: { marginTop: 18, paddingTop: 18, borderTopWidth: 1, borderTopColor: COLORS.borderLight, gap: 10 },
  adminHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  moderationCard: { gap: 10 },
  modalKeyboardAvoiding: { flex: 1 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.42)' },
  modalScrollView: { flex: 1 },
  modalScrollContent: { flexGrow: 1, justifyContent: 'flex-end' },
  modalCard: { maxHeight: '90%', padding: 22, paddingBottom: 30, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: COLORS.background, gap: 12 },
  modalTitle: { color: COLORS.darkNavy, fontSize: 21, fontWeight: '700' },
  input: { minHeight: 48, borderWidth: 1, borderColor: COLORS.borderLight, borderRadius: 12, backgroundColor: COLORS.cardWhite, paddingHorizontal: 13, color: COLORS.textDark, fontSize: 14 },
  multiline: { minHeight: 95, paddingTop: 12 },
  stars: { flexDirection: 'row', justifyContent: 'center', gap: 12, paddingVertical: 8 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  reason: { paddingVertical: 9, paddingHorizontal: 11, borderRadius: 12, borderWidth: 1, borderColor: COLORS.borderLight, backgroundColor: COLORS.cardWhite },
  reasonSelected: { backgroundColor: COLORS.darkNavy, borderColor: COLORS.darkNavy },
  reasonText: { color: COLORS.darkNavy, fontWeight: '600', fontSize: 12 },
  reasonTextSelected: { color: COLORS.cardWhite },
});
