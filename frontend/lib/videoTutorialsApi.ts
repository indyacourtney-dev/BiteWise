import { supabase, configured } from './supabase';
import { parseTutorialUrl, type TutorialPlatform } from '../utils/videoTutorials';

const MAX_TITLE_LENGTH = 120;
const MAX_COMMENT_LENGTH = 300;

interface PublicVideoRow {
  id: string;
  recipe_id: string;
  platform: TutorialPlatform;
  url: string;
  title: string | null;
  created_at: string;
  average_rating: number;
  rating_count: number;
}

interface RatingRow {
  video_id: string;
  user_id: string;
  rating: number;
  comment: string | null;
  created_at: string;
  updated_at: string;
}

interface ProfileRow {
  id: string;
  username: string | null;
}

export interface VideoTutorialRating {
  userId: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  authorName: string | null;
}

export interface VideoTutorial {
  id: string;
  recipeId: string;
  platform: TutorialPlatform;
  url: string;
  title: string | null;
  createdAt: string;
  averageRating: number;
  ratingCount: number;
  isOwn: boolean;
  ownRating: VideoTutorialRating | null;
  ratings: VideoTutorialRating[];
}

export interface VideoTutorialData {
  tutorials: VideoTutorial[];
  featured: VideoTutorial | null;
}

export interface ModerationVideo {
  id: string;
  recipe_id: string;
  platform: TutorialPlatform;
  url: string;
  title: string | null;
  submitted_by: string;
  status: 'pending' | 'approved' | 'rejected' | 'removed';
  availability_status: 'unknown' | 'available' | 'unavailable';
  is_relevant: boolean;
  created_at: string;
}

export interface VideoTutorialReport {
  id: string;
  video_id: string;
  reason: 'inappropriate' | 'irrelevant' | 'unavailable';
  details: string | null;
  status: 'open' | 'reviewed' | 'dismissed';
  created_at: string;
}

export interface VideoTutorialModerationQueue {
  videos: ModerationVideo[];
  reports: VideoTutorialReport[];
}

function assertConfigured(): void {
  if (!configured) {
    throw new Error('Video tutorials need the Supabase backend. Add the keys to frontend/.env.');
  }
}

function mapRating(row: RatingRow, authorName: string | null): VideoTutorialRating {
  return {
    userId: row.user_id,
    rating: row.rating,
    comment: row.comment,
    createdAt: row.created_at,
    authorName,
  };
}

export async function fetchVideoTutorialData(recipeId: string): Promise<VideoTutorialData> {
  assertConfigured();
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  const userId = sessionData.session?.user.id;

  const [videosResult, featuredResult] = await Promise.all([
    supabase
      .from('recipe_video_tutorials_public')
      .select('id, recipe_id, platform, url, title, created_at, average_rating, rating_count')
      .eq('recipe_id', recipeId)
      .order('average_rating', { ascending: false })
      .order('rating_count', { ascending: false }),
    supabase
      .from('recipe_video_featured_by_recipe')
      .select('id')
      .eq('recipe_id', recipeId)
      .maybeSingle(),
  ]);
  if (videosResult.error) throw new Error(videosResult.error.message);
  if (featuredResult.error) throw new Error(featuredResult.error.message);

  const rows = (videosResult.data ?? []) as PublicVideoRow[];
  if (rows.length === 0) return { tutorials: [], featured: null };
  const videoIds = rows.map(row => row.id);
  const ratingsPromise = userId
    ? supabase
        .from('video_tutorial_ratings')
        .select('video_id, user_id, rating, comment, created_at, updated_at')
        .in('video_id', videoIds)
      .order('updated_at', { ascending: false })
      .limit(50)
    : Promise.resolve({ data: [], error: null });
  const ownRatingsPromise = userId
    ? supabase
      .from('video_tutorial_ratings')
      .select('video_id, user_id, rating, comment, created_at, updated_at')
      .in('video_id', videoIds)
      .eq('user_id', userId)
    : Promise.resolve({ data: [], error: null });
  const ownVideosPromise = userId
    ? supabase
        .from('recipe_video_tutorials')
        .select('id')
        .eq('recipe_id', recipeId)
        .eq('submitted_by', userId)
    : Promise.resolve({ data: [], error: null });
  const [ratingsResult, ownRatingsResult, ownVideosResult] = await Promise.all([
    ratingsPromise,
    ownRatingsPromise,
    ownVideosPromise,
  ]);
  if (ratingsResult.error) throw new Error(ratingsResult.error.message);
  if (ownRatingsResult.error) throw new Error(ownRatingsResult.error.message);
  if (ownVideosResult.error) throw new Error(ownVideosResult.error.message);

  const ratingRowsById = new Map<string, RatingRow>();
  for (const row of [
    ...(ratingsResult.data ?? []) as RatingRow[],
    ...(ownRatingsResult.data ?? []) as RatingRow[],
  ]) {
    ratingRowsById.set(`${row.video_id}:${row.user_id}`, row);
  }
  const ratings = [...ratingRowsById.values()];
  const ownVideoIds = new Set((ownVideosResult.data ?? []).map(row => row.id));
  const userIds = [...new Set(ratings.map(row => row.user_id))];
  const namesByUserId = new Map<string, string | null>();
  if (userIds.length > 0) {
    const { data, error } = await supabase.from('profiles').select('id, username').in('id', userIds);
    if (error) throw new Error(error.message);
    for (const profile of (data ?? []) as ProfileRow[]) namesByUserId.set(profile.id, profile.username);
  }

  const ratingsByVideo = new Map<string, VideoTutorialRating[]>();
  for (const row of ratings) {
    const entries = ratingsByVideo.get(row.video_id) ?? [];
    entries.push(mapRating(row, namesByUserId.get(row.user_id) ?? null));
    ratingsByVideo.set(row.video_id, entries);
  }
  const tutorials = rows.map(row => {
    const videoRatings = ratingsByVideo.get(row.id) ?? [];
    return {
      id: row.id,
      recipeId: row.recipe_id,
      platform: row.platform,
      url: row.url,
      title: row.title,
      createdAt: row.created_at,
      averageRating: Number(row.average_rating),
      ratingCount: Number(row.rating_count),
      isOwn: ownVideoIds.has(row.id),
      ownRating: videoRatings.find(rating => rating.userId === userId) ?? null,
      ratings: videoRatings,
    };
  });
  return {
    tutorials,
    featured: tutorials.find(video => video.id === featuredResult.data?.id) ?? null,
  };
}

export async function submitVideoTutorial(recipeId: string, rawUrl: string, title: string): Promise<void> {
  assertConfigured();
  const { data: session, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw new Error(sessionError.message);
  if (!session.session?.user) throw new Error('Sign in to submit a video tutorial.');
  const parsed = parseTutorialUrl(rawUrl);
  const cleanedTitle = title.trim();
  if (cleanedTitle.length > MAX_TITLE_LENGTH) {
    throw new Error(`Keep the video title to ${MAX_TITLE_LENGTH} characters or fewer.`);
  }

  const { error } = await supabase.from('recipe_video_tutorials').insert({
    recipe_id: recipeId,
    platform: parsed.platform,
    url: parsed.url,
    title: cleanedTitle || null,
  });
  if (error?.code === '23505') {
    throw new Error('That video has already been submitted for this recipe.');
  }
  if (error) throw new Error(error.message);
}

export async function saveVideoTutorialRating(videoId: string, rating: number, comment: string): Promise<void> {
  assertConfigured();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new Error('Choose a rating from 1 to 5 stars.');
  }
  const cleanedComment = comment.trim();
  if (cleanedComment.length > MAX_COMMENT_LENGTH) {
    throw new Error(`Keep your feedback to ${MAX_COMMENT_LENGTH} characters or fewer.`);
  }
  const { error } = await supabase.from('video_tutorial_ratings').upsert(
    { video_id: videoId, rating, comment: cleanedComment || null },
    { onConflict: 'video_id,user_id' },
  );
  if (error) throw new Error(error.message);
}

export async function reportVideoTutorial(
  videoId: string,
  reason: VideoTutorialReport['reason'],
  details: string,
): Promise<void> {
  assertConfigured();
  const cleanedDetails = details.trim();
  if (cleanedDetails.length > MAX_COMMENT_LENGTH) {
    throw new Error(`Keep report details to ${MAX_COMMENT_LENGTH} characters or fewer.`);
  }
  const { error } = await supabase.from('video_tutorial_reports').insert({
    video_id: videoId,
    reason,
    details: cleanedDetails || null,
  });
  if (error?.code === '23505') throw new Error('You have already reported this video.');
  if (error) throw new Error(error.message);
}

export async function fetchVideoTutorialModerationQueue(recipeId: string): Promise<VideoTutorialModerationQueue> {
  assertConfigured();
  const [pendingResult, approvedResult, reportsResult] = await Promise.all([
    supabase
      .from('recipe_video_tutorials')
      .select('id, recipe_id, platform, url, title, submitted_by, status, availability_status, is_relevant, created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: true }),
    supabase
      .from('recipe_video_tutorials')
      .select('id, recipe_id, platform, url, title, submitted_by, status, availability_status, is_relevant, created_at')
      .eq('recipe_id', recipeId)
      .eq('status', 'approved')
      .order('created_at', { ascending: true }),
    supabase
      .from('video_tutorial_reports')
      .select('id, video_id, reason, details, status, created_at')
      .eq('status', 'open')
      .order('created_at', { ascending: true })
      .limit(50),
  ]);
  if (pendingResult.error) throw new Error(pendingResult.error.message);
  if (approvedResult.error) throw new Error(approvedResult.error.message);
  if (reportsResult.error) throw new Error(reportsResult.error.message);
  const videosById = new Map<string, ModerationVideo>();
  for (const row of [...(pendingResult.data ?? []), ...(approvedResult.data ?? [])] as ModerationVideo[]) {
    videosById.set(row.id, row);
  }
  const reports = (reportsResult.data ?? []) as VideoTutorialReport[];
  const missingVideoIds = [...new Set(reports.map(report => report.video_id))]
    .filter(id => !videosById.has(id));
  if (missingVideoIds.length > 0) {
    const { data, error } = await supabase
      .from('recipe_video_tutorials')
      .select('id, recipe_id, platform, url, title, submitted_by, status, availability_status, is_relevant, created_at')
      .in('id', missingVideoIds);
    if (error) throw new Error(error.message);
    for (const row of (data ?? []) as ModerationVideo[]) videosById.set(row.id, row);
  }
  return {
    videos: [...videosById.values()],
    reports,
  };
}

export async function moderateVideoTutorial(
  videoId: string,
  changes: Pick<ModerationVideo, 'status' | 'availability_status' | 'is_relevant'>,
): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from('recipe_video_tutorials').update(changes).eq('id', videoId);
  if (error) throw new Error(error.message);
}

export async function setFeaturedVideoTutorial(recipeId: string, videoId: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from('recipe_video_featured').upsert(
    { recipe_id: recipeId, video_id: videoId },
    { onConflict: 'recipe_id' },
  );
  if (error) throw new Error(error.message);
}

export async function clearFeaturedVideoTutorial(recipeId: string): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from('recipe_video_featured').delete().eq('recipe_id', recipeId);
  if (error) throw new Error(error.message);
}

export async function updateVideoTutorialReport(
  reportId: string,
  status: VideoTutorialReport['status'],
): Promise<void> {
  assertConfigured();
  const { error } = await supabase.from('video_tutorial_reports').update({ status }).eq('id', reportId);
  if (error) throw new Error(error.message);
}
