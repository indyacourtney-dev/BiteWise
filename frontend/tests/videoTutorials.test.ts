import { describe, expect, it } from '@jest/globals';
import { parseTutorialUrl } from '../utils/videoTutorials';

describe('video tutorial URLs', () => {
  it('recognizes YouTube Shorts and creates an embeddable URL', () => {
    expect(parseTutorialUrl('https://www.youtube.com/shorts/AbC123')).toEqual({
      platform: 'youtube',
      url: 'https://www.youtube.com/shorts/AbC123',
      normalizedUrl: 'youtube:AbC123',
      embedUrl: 'https://www.youtube.com/embed/AbC123',
    });
  });

  it('normalizes YouTube watch and short-link forms to the same video identity', () => {
    const watch = parseTutorialUrl('https://youtube.com/watch?v=AbC123&t=10');
    const short = parseTutorialUrl('https://youtu.be/AbC123');
    expect(watch.normalizedUrl).toBe(short.normalizedUrl);
    expect(watch.embedUrl).toBe('https://www.youtube.com/embed/AbC123');
    expect(short.embedUrl).toBe('https://www.youtube.com/embed/AbC123');
    expect(parseTutorialUrl('https://youtu.be/abc123').normalizedUrl).not.toBe(short.normalizedUrl);
  });

  it('uses the Monkey Bread Shorts ID and preserves the original URL', () => {
    expect(parseTutorialUrl('https://youtube.com/shorts/9G3kOosZrxE')).toMatchObject({
      url: 'https://youtube.com/shorts/9G3kOosZrxE',
      normalizedUrl: 'youtube:9G3kOosZrxE',
      embedUrl: 'https://www.youtube.com/embed/9G3kOosZrxE',
    });
  });

  it('recognizes TikTok videos and keeps short links openable without embedding', () => {
    expect(parseTutorialUrl('https://www.tiktok.com/@cook/video/1234567890')).toMatchObject({
      platform: 'tiktok',
      normalizedUrl: 'tiktok:1234567890',
      embedUrl: 'https://www.tiktok.com/player/v1/1234567890',
    });
    expect(parseTutorialUrl('https://vm.tiktok.com/ZMxyz/').embedUrl).toBeNull();
  });

  it('upgrades valid non-secure platform links to HTTPS', () => {
    expect(parseTutorialUrl('http://youtu.be/AbC123').url).toBe('https://youtu.be/AbC123');
  });

  it('rejects unsupported domains and malformed URLs', () => {
    expect(() => parseTutorialUrl('https://youtube.com.evil.example/shorts/123')).toThrow('Only YouTube and TikTok');
    expect(() => parseTutorialUrl('not a link')).toThrow('valid YouTube or TikTok');
  });
});
