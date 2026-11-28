import { useEffect, useState } from 'react';
import { isChunkLoadError, tryReloadOnceForChunk } from '@/utils/chunkReload';

export default function AppErrorFallback({
  error,
  resetError,
}: {
  error: unknown;
  resetError: () => void;
}) {
  const chunkErr = isChunkLoadError(error);
  const [isAutoReloading, setIsAutoReloading] = useState(chunkErr);

  useEffect(() => {
    if (!chunkErr) return;
    const triggered = tryReloadOnceForChunk();
    if (!triggered) {
      setIsAutoReloading(false);
    }
  }, [chunkErr]);

  if (isAutoReloading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 font-sans text-slate-700 text-sm font-medium">
        กำลังอัปเดตระบบ...
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col items-center justify-center font-sans bg-slate-50 gap-4 p-8 text-center">
      <h2 className="text-slate-900 text-xl font-bold m-0">ระบบขัดข้องชั่วคราว</h2>
      <p className="text-slate-500 text-sm m-0">
        พบข้อผิดพลาดบางอย่าง ลองรีเฟรชหน้าเว็บอีกครั้ง หรือติดต่อผู้ดูแลระบบ
      </p>
      <p className="text-slate-400 text-xs m-0 max-w-md break-words">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <button
        type="button"
        onClick={resetError}
        className="mt-2 px-6 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white border-none font-semibold cursor-pointer text-sm transition-colors"
      >
        รีเฟรชหน้าเว็บ
      </button>
    </div>
  );
}
