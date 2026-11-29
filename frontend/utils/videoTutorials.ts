export type TutorialPlatform = 'youtube' | 'tiktok';

export interface ParsedTutorialUrl {
  platform: TutorialPlatform;
  url: string;
  normalizedUrl: string;
  embedUrl: string | null;
}

export function parseTutorialUrl(value: string): ParsedTutorialUrl {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error('Enter a valid YouTube or TikTok video link.');
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Video links must use http or https.');
  }
  url.protocol = 'https:';

  const host = url.hostname.toLowerCase();
  const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);
  const tiktokHosts = new Set(['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com']);
  if (!youtubeHosts.has(host) && !tiktokHosts.has(host)) {
    throw new Error('Only YouTube and TikTok links are supported right now.');
  }

  const canonicalUrl = url.toString();
  if (canonicalUrl.length > 2048) {
    throw new Error('Keep video links to 2,048 characters or fewer.');
  }
  if (youtubeHosts.has(host)) {
    const id = host === 'youtu.be'
      ? url.pathname.split('/').filter(Boolean)[0]
      : url.searchParams.get('v')
        ?? url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
    return {
      platform: 'youtube',
      url: canonicalUrl,
      normalizedUrl: id ? `youtube:${id}` : normalizeUrl(url),
      embedUrl: id ? `https://www.youtube.com/embed/${encodeURIComponent(id)}` : null,
    };
  }

  const id = url.pathname.match(/\/video\/(\d+)/)?.[1];
  return {
    platform: 'tiktok',
    url: canonicalUrl,
    normalizedUrl: id ? `tiktok:${id}` : normalizeUrl(url),
    embedUrl: id ? `https://www.tiktok.com/player/v1/${id}` : null,
  };
}

function normalizeUrl(url: URL): string {
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.hostname.toLowerCase()}${path}`;
}
