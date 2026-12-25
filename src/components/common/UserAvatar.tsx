import { useState, type ReactNode } from 'react';
import { isExpiredDiscordAttachmentUrl } from '@/utils/discordUtils';
import { isSafeHttpUrl } from '@/utils/sanitize';

interface UserAvatarProps {
  src?: string | null;
  name?: string | null;
  alt?: string;
  className?: string;
  imgClassName?: string;
  fallback?: ReactNode;
  fallbackInitial?: string;
  onImageError?: (failedUrl: string) => void;
}

/**
 * Renders a user avatar image with automatic fallback to an initial (or custom node)
 * when the URL is missing, unsafe, an expired Discord attachment, or fails to load.
 */
export default function UserAvatar({
  src,
  name,
  alt = '',
  className = 'w-8 h-8 rounded-lg bg-purple-100 text-purple-700 border border-purple-200/60 flex items-center justify-center font-bold text-xs overflow-hidden shrink-0',
  imgClassName = 'w-full h-full object-cover',
  fallback,
  fallbackInitial = '?',
  onImageError,
}: UserAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const trimmedSrc = src?.trim() ?? '';
  const canTryImage =
    Boolean(trimmedSrc) &&
    isSafeHttpUrl(trimmedSrc) &&
    !isExpiredDiscordAttachmentUrl(trimmedSrc) &&
    failedSrc !== trimmedSrc;

  const resolvedInitial = name?.trim()
    ? name.trim().charAt(0).toUpperCase()
    : fallbackInitial;

  return (
    <div className={className}>
      {canTryImage ? (
        <img
          src={trimmedSrc}
          alt={alt}
          className={imgClassName}
          onError={() => {
            setFailedSrc(trimmedSrc);
            onImageError?.(trimmedSrc);
          }}
        />
      ) : (
        fallback ?? <span className="select-none">{resolvedInitial}</span>
      )}
    </div>
  );
}
