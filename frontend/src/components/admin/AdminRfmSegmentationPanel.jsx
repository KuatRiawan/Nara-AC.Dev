import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { useToast } from '../ui/toast';
import { cn } from '../../lib/utils';
import {
  ENGINE_C_SEGMENTS,
  SEGMENT_RECOMMENDATIONS_MAP,
  getRfmBadge,
  formatRupiahIdr,
  formatRecencyHari,
  formatAvgGapHari,
  cleanCustomerName,
  formatCustomerCode,
  formatScoredTimestamp,
} from '../../utils/rfmSegments';
import {
  BrainCircuit,
  RefreshCw,
  Search,
  X,
  AlertTriangle,
  CheckCircle2,
  Info,
  Users,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Sparkles,
  Phone,
} from 'lucide-react';

const ITEMS_PER_PAGE = 10;

function coerceClientRfmRow(raw) {
  const rawFreq = raw?.rfm_frequency ?? raw?.total_order ?? raw?.total_booking ?? 0;
  const frequency = rawFreq == null || rawFreq === '' ? 0 : Math.max(0, Math.trunc(Number(rawFreq) || 0));

  const rawRecency = raw?.rfm_recency_hari;
  const recencyHari =
    rawRecency === null || rawRecency === undefined || rawRecency === ''
      ? frequency <= 0
        ? -1
        : 0
      : Math.trunc(Number(rawRecency));

  const rawMonetary = raw?.rfm_monetary ?? raw?.total_belanja ?? 0;
  const monetary = rawMonetary == null || rawMonetary === '' ? 0 : Number(rawMonetary) || 0;

  // Pertahankan null secara ketat agar pelanggan 0/1 transaksi tidak pernah berubah menjadi 0 hari
  const rawJeda = raw?.rfm_jeda_hari;
  const jedaHari =
    rawJeda === null || rawJeda === undefined || rawJeda === '' || Number.isNaN(Number(rawJeda))
      ? null
      : Number(rawJeda);

  const segmen =
    (raw?.segmen && ENGINE_C_SEGMENTS.includes(raw.segmen) && raw.segmen) ||
    (raw?.segmen_rfm && ENGINE_C_SEGMENTS.includes(raw.segmen_rfm) && raw.segmen_rfm) ||
    raw?.segmen ||
    (frequency <= 0 ? 'Terdaftar Belum Transaksi' : 'Pelanggan Potensial');

  const sumber = raw?.segmen_sumber || 'quantile';
  const badgeInfo = getRfmBadge(segmen);
  const cluster =
    raw?.cluster !== undefined && raw?.cluster !== null
      ? Number(raw.cluster)
      : sumber === 'kmeans' && badgeInfo?.cluster != null
        ? badgeInfo.cluster
        : null;

  const rekomendasi =
    raw?.rekomendasi_aksi ||
    SEGMENT_RECOMMENDATIONS_MAP[segmen] ||
    'Pantau aktivitas pelanggan secara berkala.';

  return {
    ...raw,
    display_nama: cleanCustomerName(raw?.nama),
    display_kode: formatCustomerCode(raw),
    rfm_recency_hari: recencyHari,
    rfm_frequency: frequency,
    rfm_monetary: monetary,
    rfm_jeda_hari: jedaHari,
    segmen,
    segmen_sumber: sumber,
    cluster,
    rekomendasi_aksi: rekomendasi,
    segment_priority: badgeInfo?.priority ?? 8,
  };
}

export default function AdminRfmSegmentationPanel({ aiStatus = null }) {
  const { success: showSuccess, error: showError } = useToast();

  const [customers, setCustomers] = useState([]);
  const [rfmMeta, setRfmMeta] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState(null);

  const [selectedSegment, setSelectedSegment] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortConfig, setSortConfig] = useState({ key: 'monetary', dir: 'desc' });
  const [currentPage, setCurrentPage] = useState(1);

  const fetchRfmCustomers = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setErrorMsg('');
    try {
      const res = await api.get('/admin/customers', {
        params: { aktif: true, limit: 1000 },
      });
      const rawRows = Array.isArray(res?.data)
        ? res.data
        : Array.isArray(res?.data?.data)
          ? res.data.data
          : Array.isArray(res)
            ? res
            : [];
      const metaObj = res?.meta || res?.data?.meta || null;

      setCustomers(rawRows.map(coerceClientRfmRow));
      setRfmMeta(metaObj?.rfm_summary || null);
    } catch (err) {
      const msg =
        err?.error?.message ||
        err?.response?.data?.error?.message ||
        err?.message ||
        'Gagal memuat data segmentasi RFM pelanggan.';
      setErrorMsg(msg);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchRfmCustomers();
  }, [fetchRfmCustomers]);

  const handleSyncSegments = async () => {
    if (syncing) return;
    setSyncing(true);
    setSyncNotice(null);
    try {
      const res = await api.post('/admin/segments/run', {});
      const payload = res?.total !== undefined ? res : res?.data || {};
      const activeScorer = payload.effective_scorer || payload.scorer || 'quantile';
      const tierLabel = activeScorer === 'kmeans' ? 'Engine C · K-Means (k=6)' : 'RFM Kuantil (Fallback)';
      const totalSynced = Number(payload.total ?? 0);
      const latencyMs = Number(payload.latency_ms ?? 0);
      const fallbackCount = Number(payload.fallback_count ?? 0);

      await fetchRfmCustomers({ silent: true });

      setSyncNotice({
        total: totalSynced,
        tierLabel,
        isKmeans: activeScorer === 'kmeans',
        latencyMs,
        fallbackCount,
      });
      showSuccess(`Segmentasi RFM diperbarui (${totalSynced} pelanggan · ${tierLabel}).`);
    } catch (err) {
      const msg =
        err?.error?.message ||
        err?.response?.data?.error?.message ||
        err?.message ||
        'Gagal menyinkronkan segmentasi pelanggan.';
      showError(msg);
    } finally {
      setSyncing(false);
    }
  };

  const segmentCounts = useMemo(() => {
    const counts = { ALL: customers.length };
    for (const seg of ENGINE_C_SEGMENTS) {
      counts[seg] = 0;
    }
    for (const c of customers) {
      if (counts[c.segmen] !== undefined) {
        counts[c.segmen] += 1;
      } else {
        counts[c.segmen] = (counts[c.segmen] || 0) + 1;
      }
    }
    return counts;
  }, [customers]);

  const computedSummary = useMemo(() => {
    if (rfmMeta) {
      return {
        scorerTier: rfmMeta.scorer_tier || 'quantile',
        lastScoredAt: rfmMeta.last_scored_at || null,
        unscoredFallbackCount: Number(rfmMeta.unscored_fallback_count || 0),
      };
    }
    let kmeansCount = 0;
    let quantileCount = 0;
    let maxTs = 0;
    let latestIso = null;
    for (const c of customers) {
      if (c.segmen_sumber === 'kmeans') kmeansCount += 1;
      else quantileCount += 1;
      if (c.segmen_discored_at) {
        const ts = new Date(c.segmen_discored_at).getTime();
        if (!Number.isNaN(ts) && ts > maxTs) {
          maxTs = ts;
          latestIso = new Date(ts).toISOString();
        }
      }
    }
    const scorerTier =
      kmeansCount > 0 && quantileCount === 0
        ? 'kmeans'
        : kmeansCount > 0 && quantileCount > 0
          ? 'mixed'
          : 'quantile';
    return {
      scorerTier,
      lastScoredAt: latestIso,
      unscoredFallbackCount: 0,
    };
  }, [rfmMeta, customers]);

  const formattedLastScoredAt = useMemo(
    () => formatScoredTimestamp(computedSummary.lastScoredAt),
    [computedSummary.lastScoredAt],
  );

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = customers.filter((c) => {
      if (selectedSegment !== 'ALL' && c.segmen !== selectedSegment) return false;
      if (q) {
        const matchNama = c.display_nama.toLowerCase().includes(q);
        const matchKode = c.display_kode.toLowerCase().includes(q);
        const matchKontak = String(c.kontak || '').toLowerCase().includes(q);
        return matchNama || matchKode || matchKontak;
      }
      return true;
    });

    const { key, dir } = sortConfig;
    const mult = dir === 'asc' ? 1 : -1;

    return [...filtered].sort((a, b) => {
      if (key === 'recency') {
        const aUntransacted = a.rfm_recency_hari < 0 || a.rfm_frequency <= 0;
        const bUntransacted = b.rfm_recency_hari < 0 || b.rfm_frequency <= 0;
        if (aUntransacted !== bUntransacted) {
          return aUntransacted ? 1 : -1;
        }
        if (!aUntransacted && a.rfm_recency_hari !== b.rfm_recency_hari) {
          return (a.rfm_recency_hari - b.rfm_recency_hari) * mult;
        }
      } else if (key === 'frequency') {
        if (a.rfm_frequency !== b.rfm_frequency) {
          return (a.rfm_frequency - b.rfm_frequency) * mult;
        }
      } else if (key === 'monetary') {
        if (a.rfm_monetary !== b.rfm_monetary) {
          return (a.rfm_monetary - b.rfm_monetary) * mult;
        }
      }

      if (a.segment_priority !== b.segment_priority) {
        return a.segment_priority - b.segment_priority;
      }
      if (b.rfm_monetary !== a.rfm_monetary) {
        return b.rfm_monetary - a.rfm_monetary;
      }
      return (a.id || 0) - (b.id || 0);
    });
  }, [customers, selectedSegment, searchQuery, sortConfig]);

  useEffect(() => {
    setCurrentPage(1);
  }, [selectedSegment, searchQuery, sortConfig]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * ITEMS_PER_PAGE;
    return filteredAndSorted.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredAndSorted, safePage]);

  const handleSortToggle = (columnKey) => {
    setSortConfig((prev) => {
      if (prev.key === columnKey) {
        return { key: columnKey, dir: prev.dir === 'asc' ? 'desc' : 'asc' };
      }
      // Recency paling intuitif dimulai dari terkecil (terbaru), Frequency & Monetary dari terbesar
      return { key: columnKey, dir: columnKey === 'recency' ? 'asc' : 'desc' };
    });
  };

  const renderSortIcon = (columnKey) => {
    if (sortConfig.key !== columnKey) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />;
    }
    return sortConfig.dir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-600 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-600 shrink-0" />
    );
  };

  const getAriaSort = (columnKey) => {
    if (sortConfig.key !== columnKey) return 'none';
    return sortConfig.dir === 'asc' ? 'ascending' : 'descending';
  };

  const isAiOffline = aiStatus !== null && aiStatus?.tersedia === false;
  const isFallbackTier = !loading && customers.length > 0 && computedSummary.scorerTier !== 'kmeans';

  return (
    <div
      data-testid="admin-rfm-segmentation-panel"
      className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden"
    >
      {/* Panel Header */}
      <div className="p-5 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 bg-indigo-50 text-indigo-600 rounded-xl border border-indigo-200/60 shrink-0 mt-0.5">
            <BrainCircuit className="w-4 h-4" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-sm text-slate-900">
                Segmentasi Pelanggan RFM (Engine C · K-Means)
              </h3>
              <span
                className={cn(
                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border',
                  computedSummary.scorerTier === 'kmeans'
                    ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                    : computedSummary.scorerTier === 'mixed'
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200',
                )}
              >
                <Sparkles className="w-3 h-3" />
                <span>
                  {computedSummary.scorerTier === 'kmeans'
                    ? 'Engine C · K-Means (k=6)'
                    : computedSummary.scorerTier === 'mixed'
                      ? 'K-Means + Fallback Kuantil'
                      : 'Tier Fallback · RFM Kuantil'}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
              <span className="font-medium text-slate-600">
                Basis data: seluruh riwayat transaksi · Lifetime RFM
              </span>
              <span className="text-slate-300 hidden sm:inline">•</span>
              <span>{customers.length} pelanggan aktif</span>
              {formattedLastScoredAt && (
                <>
                  <span className="text-slate-300 hidden sm:inline">•</span>
                  <span className="text-[11px] text-slate-500">
                    Pembaruan terakhir: <strong className="font-semibold text-slate-700">{formattedLastScoredAt}</strong>
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={syncing || loading}
            onClick={handleSyncSegments}
            className="rounded-xl border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100 font-bold text-xs h-9 px-3.5 flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={cn('w-3.5 h-3.5 text-indigo-600', syncing && 'animate-spin')} />
            <span>{syncing ? 'Menyinkronkan...' : 'Sinkronkan Segmen'}</span>
          </Button>
        </div>
      </div>

      {/* Status, Sync Notice, Error, and Fallback Banners */}
      {(errorMsg || syncNotice || isAiOffline || isFallbackTier) && (
        <div className="px-5 pt-4 space-y-2.5">
          {errorMsg && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
            >
              <div className="flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{errorMsg}</span>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => fetchRfmCustomers()}
                className="h-7 px-3 text-xs rounded-lg border-rose-200 bg-white text-rose-700 hover:bg-rose-100 cursor-pointer shrink-0"
              >
                Muat Ulang
              </Button>
            </div>
          )}

          {syncNotice && (
            <div className="p-3 rounded-xl bg-emerald-50/80 border border-emerald-200 text-emerald-900 text-xs flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-wrap">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>
                  Sinkronisasi selesai: <strong>{syncNotice.total} pelanggan</strong> diperbarui melalui{' '}
                  <strong>{syncNotice.tierLabel}</strong> dalam{' '}
                  <span className="font-mono font-semibold">{syncNotice.latencyMs} ms</span>
                  {syncNotice.fallbackCount > 0 ? ` (${syncNotice.fallbackCount} baris menggunakan fallback kuantil)` : ''}.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSyncNotice(null)}
                aria-label="Tutup pemberitahuan sinkronisasi"
                className="p-1 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!errorMsg && isAiOffline && (
            <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                <strong>AI-Service sedang offline / standby:</strong> Menampilkan data segmentasi RFM tersimpan dari PostgreSQL dan aturan fallback kuantil tanpa mengganggu operasional dashboard.
              </span>
            </div>
          )}

          {!errorMsg && !isAiOffline && isFallbackTier && (
            <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200/80 text-sky-900 text-xs flex items-start gap-2.5">
              <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                Menampilkan segmentasi dari tier kalibrasi <strong>RFM Kuantil / Data Tersimpan</strong>. Gunakan tombol <strong>Sinkronkan Segmen</strong> untuk memperbarui skor klaster pelanggan.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Filter Pills & Search Toolbar */}
      <div className="p-5 pb-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filter Segmen RFM">
          <button
            type="button"
            onClick={() => setSelectedSegment('ALL')}
            className={cn(
              'px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5',
              selectedSegment === 'ALL'
                ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100',
            )}
          >
            <span>Semua Segmen</span>
            <span
              className={cn(
                'px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold',
                selectedSegment === 'ALL' ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700',
              )}
            >
              {segmentCounts.ALL || 0}
            </span>
          </button>

          {ENGINE_C_SEGMENTS.map((seg) => {
            const style = getRfmBadge(seg);
            const active = selectedSegment === seg;
            const count = segmentCounts[seg] || 0;
            return (
              <button
                key={seg}
                type="button"
                onClick={() => setSelectedSegment(seg)}
                className={cn(
                  'px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center gap-1.5',
                  active ? style.activePill : style.inactivePill,
                )}
              >
                <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', active ? 'bg-white' : style.dot)} />
                <span>{seg}</span>
                <span
                  className={cn(
                    'px-1.5 py-0.2 rounded-full text-[10px] font-mono font-bold',
                    active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full xl:w-72 shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <Input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama, kode CUST, atau kontak..."
            aria-label="Cari pelanggan di tabel RFM"
            className="h-9 pl-8.5 pr-8 text-xs rounded-xl border-slate-200 bg-slate-50/50 focus:bg-white"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Bersihkan pencarian RFM"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Table Content (Commit 0bf8d08 sticky header & scroll container pattern) */}
      <div className="border-t border-slate-100">
        {loading ? (
          <div className="overflow-x-auto" data-testid="rfm-loading-skeleton">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-100 text-slate-500 uppercase font-bold text-[11px]">
                <tr>
                  <th className="py-3 px-4">Pelanggan</th>
                  <th className="py-3 px-4 text-center">Recency (Hari)</th>
                  <th className="py-3 px-4 text-center">Frequency (Total Order)</th>
                  <th className="py-3 px-4 text-right">Monetary (Rp)</th>
                  <th className="py-3 px-4 text-center">Rata-rata Jeda Order (Hari)</th>
                  <th className="py-3 px-4">Segmen Engine C</th>
                  <th className="py-3 px-4">Rekomendasi Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {[1, 2, 3, 4, 5].map((sk) => (
                  <tr key={sk} className="animate-pulse">
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-32 bg-slate-200 rounded mb-1.5" />
                      <div className="h-2.5 w-24 bg-slate-100 rounded" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-14 bg-slate-200 rounded mx-auto" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-12 bg-slate-200 rounded mx-auto" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-24 bg-slate-200 rounded ml-auto" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-16 bg-slate-100 rounded mx-auto" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-5 w-28 bg-slate-200 rounded-full" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-48 bg-slate-100 rounded" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : filteredAndSorted.length === 0 ? (
          <div className="py-12 px-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <Users className="w-6 h-6" />
            </div>
            <h4 className="font-bold text-slate-900 text-sm">
              {customers.length === 0
                ? 'Belum Ada Data Pelanggan Aktif'
                : 'Tidak Ada Pelanggan Sesuai Filter Segmen'}
            </h4>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              {customers.length === 0
                ? 'Data segmentasi RFM akan muncul secara otomatis setelah pelanggan terdaftar atau bertransaksi di sistem.'
                : 'Coba ubah pilihan segmen atau kata kunci pencarian untuk melihat pelanggan lainnya.'}
            </p>
            {(selectedSegment !== 'ALL' || searchQuery.trim() !== '') && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setSelectedSegment('ALL');
                  setSearchQuery('');
                }}
                className="mt-4 rounded-xl border-slate-200 text-xs font-bold h-8 px-3.5 cursor-pointer"
              >
                Reset Filter
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-100 text-slate-500 uppercase font-bold text-[11px]">
                  <tr>
                    <th className="py-3 px-4 whitespace-nowrap">Pelanggan</th>
                    <th className="py-3 px-4 text-center whitespace-nowrap" aria-sort={getAriaSort('recency')}>
                      <button
                        type="button"
                        onClick={() => handleSortToggle('recency')}
                        className="inline-flex items-center justify-center gap-1 uppercase font-bold text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Recency (Hari)</span>
                        {renderSortIcon('recency')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-center whitespace-nowrap" aria-sort={getAriaSort('frequency')}>
                      <button
                        type="button"
                        onClick={() => handleSortToggle('frequency')}
                        className="inline-flex items-center justify-center gap-1 uppercase font-bold text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Frequency (Total Order)</span>
                        {renderSortIcon('frequency')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-right whitespace-nowrap" aria-sort={getAriaSort('monetary')}>
                      <button
                        type="button"
                        onClick={() => handleSortToggle('monetary')}
                        className="inline-flex items-center justify-end gap-1 uppercase font-bold text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer ml-auto"
                      >
                        <span>Monetary (Rp)</span>
                        {renderSortIcon('monetary')}
                      </button>
                    </th>
                    <th className="py-3 px-4 text-center whitespace-nowrap">Rata-rata Jeda Order (Hari)</th>
                    <th className="py-3 px-4 whitespace-nowrap">Segmen Engine C</th>
                    <th className="py-3 px-4 min-w-[240px]">Rekomendasi Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRows.map((row) => {
                    const badge = getRfmBadge(row.segmen);
                    const recencyDisp = formatRecencyHari(row.rfm_recency_hari, row.rfm_frequency);
                    const gapDisp = formatAvgGapHari(row.rfm_jeda_hari);

                    return (
                      <tr key={row.id || row.display_kode} className="hover:bg-slate-50/70 transition-colors">
                        {/* 1. Pelanggan */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-700 border border-blue-100 flex items-center justify-center font-black text-xs shrink-0">
                              {row.display_nama.charAt(0).toUpperCase()}
                            </div>
                            <div>
                              <Link
                                to={`/admin/customers?viewId=${row.id}`}
                                className="font-bold text-slate-900 hover:text-blue-600 hover:underline block leading-snug"
                              >
                                {row.display_nama}
                              </Link>
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                                <span className="font-mono font-bold text-slate-600">{row.display_kode}</span>
                                {row.kontak && (
                                  <>
                                    <span className="text-slate-300">·</span>
                                    <span className="inline-flex items-center gap-1 font-mono">
                                      <Phone className="w-2.5 h-2.5 text-slate-400" />
                                      {row.kontak}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* 2. Recency */}
                        <td className="py-3 px-4 text-center whitespace-nowrap font-mono">
                          {recencyDisp.isMuted ? (
                            <span className="text-[11px] text-slate-400 italic font-sans">{recencyDisp.text}</span>
                          ) : (
                            <div>
                              <span className="font-semibold text-slate-800">{recencyDisp.text}</span>
                              {recencyDisp.subtext && (
                                <span className="block text-[10px] font-sans font-semibold text-emerald-600">
                                  {recencyDisp.subtext}
                                </span>
                              )}
                            </div>
                          )}
                        </td>

                        {/* 3. Frequency */}
                        <td className="py-3 px-4 text-center whitespace-nowrap font-mono">
                          <span
                            className={cn(
                              'font-bold',
                              row.rfm_frequency > 0 ? 'text-blue-700' : 'text-slate-400',
                            )}
                          >
                            {row.rfm_frequency} order
                          </span>
                        </td>

                        {/* 4. Monetary */}
                        <td className="py-3 px-4 text-right whitespace-nowrap font-mono font-semibold text-slate-900">
                          {formatRupiahIdr(row.rfm_monetary)}
                        </td>

                        {/* 5. Rata-rata Jeda Order */}
                        <td className="py-3 px-4 text-center whitespace-nowrap font-mono">
                          {gapDisp.isMuted ? (
                            <span className="text-[11px] text-slate-400 italic font-sans">{gapDisp.text}</span>
                          ) : (
                            <span className="text-slate-700 font-medium">{gapDisp.text}</span>
                          )}
                        </td>

                        {/* 6. Segmen Badge + Cluster/Tier Indicator */}
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold border',
                                badge?.bg || 'bg-slate-50 text-slate-700 border-slate-200',
                              )}
                            >
                              <span className={cn('w-1.5 h-1.5 rounded-full shrink-0', badge?.dot || 'bg-slate-400')} />
                              <span>{row.segmen}</span>
                            </span>
                            {row.cluster !== null && row.cluster !== undefined ? (
                              <span
                                title={`Engine C K-Means Cluster ${row.cluster}`}
                                className="px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200 font-mono text-[10px] font-bold"
                              >
                                C{row.cluster}
                              </span>
                            ) : (
                              <span
                                title="Discoring melalui aturan kuantil populasi"
                                className="px-1.5 py-0.5 rounded-md bg-slate-50 text-slate-500 border border-slate-200 text-[10px] font-medium"
                              >
                                Kuantil
                              </span>
                            )}
                          </div>
                        </td>

                        {/* 7. Rekomendasi Aksi */}
                        <td className="py-3 px-4 text-slate-700 font-medium leading-relaxed">
                          {row.rekomendasi_aksi}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer (10 rows per page) */}
            <div className="p-3.5 px-5 bg-slate-50/70 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500 font-medium">
              <div>
                Menampilkan{' '}
                <strong className="text-slate-900">{(safePage - 1) * ITEMS_PER_PAGE + 1}</strong> -{' '}
                <strong className="text-slate-900">
                  {Math.min(filteredAndSorted.length, safePage * ITEMS_PER_PAGE)}
                </strong>{' '}
                dari <strong className="text-slate-900">{filteredAndSorted.length}</strong> pelanggan
                {selectedSegment !== 'ALL' ? ` (segmen ${selectedSegment})` : ''}
              </div>

              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    disabled={safePage === 1}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-2xs transition-all"
                  >
                    Sebelumnya
                  </button>
                  <span className="px-2.5 py-1 font-bold text-slate-800">
                    Hal {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    disabled={safePage === totalPages}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-2xs transition-all"
                  >
                    Selanjutnya
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
