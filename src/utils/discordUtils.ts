/**
 * Computes Discord's deterministic default embed avatar URL for a Snowflake ID.
 */
export function getDefaultDiscordAvatar(discordId?: string | null): string {
  if (!discordId) {
    return 'https://cdn.discordapp.com/embed/avatars/0.png';
  }
  try {
    const idx = Number((BigInt(discordId.trim()) >> 22n) % 6n);
    return `https://cdn.discordapp.com/embed/avatars/${idx}.png`;
  } catch {
    return 'https://cdn.discordapp.com/embed/avatars/0.png';
  }
}

/**
 * Returns true if a Discord CDN attachment URL carries an expired `ex` hex timestamp.
 * Avoids firing doomed 404 requests for expired `cdn.discordapp.com/attachments/...` URLs.
 */
export function isExpiredDiscordAttachmentUrl(raw: string, nowMs = Date.now()): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host !== 'cdn.discordapp.com' && host !== 'media.discordapp.net') {
      return false;
    }
    if (!parsed.pathname.startsWith('/attachments/')) {
      return false;
    }
    const ex = parsed.searchParams.get('ex');
    if (!ex || !/^[0-9a-f]+$/i.test(ex)) {
      return false;
    }
    const expiresAtMs = Number.parseInt(ex, 16) * 1000;
    return Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs;
  } catch {
    return false;
  }
}

/**
 * Extracts the user's avatar URL from Discord OAuth session metadata
 * Supports custom avatars, animated avatars, and official Discord default avatars
 */
export function getDiscordAvatar(session: any, fallbackDiscordId?: string): string {
  const meta = session?.user?.user_metadata || {};
  const identity = session?.user?.identities?.find((i: any) => i.provider === 'discord');
  const idData = identity?.identity_data || {};

  // 1. Resolve Discord Snowflake ID (Numeric ID, NOT UUID)
  const discordId = 
    fallbackDiscordId || 
    meta.provider_id || 
    meta.sub || 
    idData.provider_id || 
    idData.sub || 
    (identity?.id && !identity.id.includes('-') ? identity.id : undefined);

  // 2. Check if there is a custom avatar hash
  const avatarHash = meta.avatar || idData.avatar;
  if (discordId && avatarHash) {
    const ext = String(avatarHash).startsWith('a_') ? 'gif' : 'png';
    return `https://cdn.discordapp.com/avatars/${discordId}/${avatarHash}.${ext}?size=256`;
  }

  // 3. Direct URLs provided by Supabase / Discord
  const directUrl = meta.avatar_url || meta.picture || idData.avatar_url || idData.picture;
  if (directUrl && typeof directUrl === 'string' && !directUrl.includes('undefined')) {
    return directUrl;
  }

  // 4. Default Discord Avatar fallback based on Discord Snowflake ID
  if (discordId) {
    return getDefaultDiscordAvatar(discordId);
  }

  return '';
}
