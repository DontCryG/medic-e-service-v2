const CHUNK_RELOAD_KEY = 'chunk-reload-attempted';

export function tryReloadOnceForChunk(): boolean {
  try {
    if (window.sessionStorage.getItem(CHUNK_RELOAD_KEY) === 'true') {
      return false;
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_KEY, 'true');
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

export function clearChunkReloadFlag(): void {
  try {
    window.sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {
    // ignore storage errors
  }
}

export function isChunkLoadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : '';
  return (
    msg.includes('Importing a module script failed') ||
    msg.includes('Failed to fetch dynamically imported module') ||
    msg.includes('dynamically imported module')
  );
}
