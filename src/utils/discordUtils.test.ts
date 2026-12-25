import { describe, it, expect } from 'vitest';
import { getDefaultDiscordAvatar, isExpiredDiscordAttachmentUrl } from './discordUtils';

describe('discordUtils', () => {
  it('detects expired Discord CDN attachment URLs by hex ex timestamp', () => {
    const expiredUrl =
      'https://cdn.discordapp.com/attachments/1431966014354096128/1516453129229566014/IMG_0478.png?ex=6b234c48&is=6b21fac8&hm=abc';
    const afterExpiry = (0x6b234c48 + 60) * 1000;
    const beforeExpiry = (0x6b234c48 - 60) * 1000;

    expect(isExpiredDiscordAttachmentUrl(expiredUrl, afterExpiry)).toBe(true);
    expect(isExpiredDiscordAttachmentUrl(expiredUrl, beforeExpiry)).toBe(false);
  });

  it('does not treat regular Discord avatar URLs or external URLs as expired attachments', () => {
    expect(
      isExpiredDiscordAttachmentUrl(
        'https://cdn.discordapp.com/avatars/1019229994079227994/abc123.png?size=256',
        Date.now()
      )
    ).toBe(false);
    expect(isExpiredDiscordAttachmentUrl('https://example.com/avatar.png?ex=1', Date.now())).toBe(
      false
    );
    expect(isExpiredDiscordAttachmentUrl('not-a-url', Date.now())).toBe(false);
  });

  it('computes deterministic default Discord embed avatars', () => {
    expect(getDefaultDiscordAvatar('1019229994079227994')).toMatch(
      /^https:\/\/cdn\.discordapp\.com\/embed\/avatars\/[0-5]\.png$/
    );
    expect(getDefaultDiscordAvatar(null)).toBe('https://cdn.discordapp.com/embed/avatars/0.png');
  });
});
