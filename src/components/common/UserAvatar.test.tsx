import { describe, it, expect, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import UserAvatar from './UserAvatar';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function mountAvatar(props: React.ComponentProps<typeof UserAvatar>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(<UserAvatar {...props} />);
  });
  return {
    container,
    rerender: (nextProps: React.ComponentProps<typeof UserAvatar>) => {
      act(() => {
        root.render(<UserAvatar {...nextProps} />);
      });
    },
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('UserAvatar', () => {
  it('falls back to initial on image error and resets when src changes', () => {
    const onImageError = vi.fn();
    const { container, rerender, unmount } = mountAvatar({
      src: 'https://example.com/broken.png',
      name: 'somchai',
      onImageError,
    });

    const img = container.querySelector('img');
    expect(img).not.toBeNull();

    act(() => {
      img!.dispatchEvent(new Event('error'));
    });

    expect(onImageError).toHaveBeenCalledWith('https://example.com/broken.png');
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('S');

    rerender({
      src: 'https://example.com/fixed.png',
      name: 'somchai',
      onImageError,
    });

    const updatedImg = container.querySelector('img');
    expect(updatedImg).not.toBeNull();
    expect(updatedImg?.getAttribute('src')).toBe('https://example.com/fixed.png');

    unmount();
  });

  it('skips rendering img for expired Discord attachment URLs and unsafe URLs', () => {
    const expiredUrl =
      'https://cdn.discordapp.com/attachments/1431966014354096128/1516453129229566014/IMG_0478.png?ex=6b234c48&is=6b21fac8&hm=abc';

    const { container, rerender, unmount } = mountAvatar({
      src: expiredUrl,
      name: 'Killua Dekbadz',
    });

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('K');

    rerender({
      src: 'javascript:alert(1)',
      name: 'Killua Dekbadz',
      fallback: <span data-testid="custom-fallback">X</span>,
    });

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-testid="custom-fallback"]')?.textContent).toBe('X');

    unmount();
  });
});
