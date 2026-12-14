import { useState, useEffect, useCallback } from 'react';
import { WifiOff, RefreshCw, CheckCircle2, X } from 'lucide-react';

export default function OfflineBanner() {
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const [showRestored, setShowRestored] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [isChecking, setIsChecking] = useState(false);

  const checkConnection = useCallback(() => {
    setIsChecking(true);
    const online = typeof navigator === 'undefined' ? true : navigator.onLine;
    setTimeout(() => {
      if (online) {
        setIsOffline(false);
        setDismissed(false);
        setShowRestored(true);
        setTimeout(() => setShowRestored(false), 3000);
      } else {
        setIsOffline(true);
      }
      setIsChecking(false);
    }, 300);
  }, []);

  useEffect(() => {
    const handleOffline = () => {
      setIsOffline(true);
      setDismissed(false);
      setShowRestored(false);
    };

    const handleOnline = () => {
      setIsOffline(false);
      setDismissed(false);
      setShowRestored(true);
      setTimeout(() => setShowRestored(false), 3000);
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  if (showRestored && !isOffline) {
    return (
      <div
        role="status"
        aria-live="polite"
        className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-80 z-50 bg-emerald-700 text-white px-4 py-3 rounded-2xl shadow-lg flex items-center gap-2.5 text-xs font-semibold"
      >
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        <span>Koneksi internet kembali tersambung.</span>
      </div>
    );
  }

  if (!isOffline || dismissed) return null;

  return (
    <div
      role="alert"
      className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-6 sm:w-96 z-50 bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-xl border border-slate-700 flex items-center justify-between gap-3 text-xs"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
        <p className="font-medium leading-snug">
          Koneksi internet terputus. Periksa jaringan Anda untuk melanjutkan.
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={checkConnection}
          disabled={isChecking}
          className="px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isChecking ? 'animate-spin' : ''}`} />
          <span>Coba</span>
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Tutup notifikasi offline"
          className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
