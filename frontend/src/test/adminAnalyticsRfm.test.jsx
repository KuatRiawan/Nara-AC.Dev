import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminRfmSegmentationPanel from '../components/admin/AdminRfmSegmentationPanel';
import AdminAnalytics from '../pages/admin/AdminAnalytics';
import api from '../api';

vi.mock('../api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

const mockToast = {
  error: vi.fn(),
  success: vi.fn(),
};

vi.mock('../components/ui/toast', () => ({
  useToast: () => mockToast,
}));

const SIX_SEGMENT_CUSTOMERS = [
  {
    id: 1,
    kode_pelanggan: 'CUST-0001',
    nama: 'Bpk/Ibu Ahmad',
    kontak: '085200010001',
    rfm_recency_hari: 12,
    rfm_frequency: 9,
    rfm_monetary: 1550000,
    rfm_jeda_hari: 48,
    segmen: 'Champions',
    segmen_sumber: 'kmeans',
    segmen_discored_at: '2026-12-17T10:00:00.000Z',
    cluster: 5,
    rekomendasi_aksi: 'Prioritaskan jadwal teknisi & tawarkan program loyalti VIP.',
  },
  {
    id: 2,
    kode_pelanggan: 'CUST-0002',
    nama: 'PT. Sinar Makmur',
    kontak: '085200020002',
    rfm_recency_hari: 45,
    rfm_frequency: 4,
    rfm_monetary: 880000,
    rfm_jeda_hari: 72,
    segmen: 'Pelanggan Loyal',
    segmen_sumber: 'kmeans',
    segmen_discored_at: '2026-12-17T10:00:00.000Z',
    cluster: 1,
    rekomendasi_aksi: 'Tawarkan paket cuci rutin berkala atau upsell cuci foam.',
  },
  {
    id: 3,
    kode_pelanggan: 'CUST-0003',
    nama: 'Bpk/Ibu Dewi',
    kontak: '085200030003',
    rfm_recency_hari: 30,
    rfm_frequency: 2,
    rfm_monetary: 450000,
    rfm_jeda_hari: 180,
    segmen: 'Potensial Tinggi',
    segmen_sumber: 'kmeans',
    segmen_discored_at: '2026-12-17T10:00:00.000Z',
    cluster: 4,
    rekomendasi_aksi: 'Kirim pengingat servis berkala 3 bulanan untuk memperpendek jeda order.',
  },
  {
    id: 4,
    kode_pelanggan: 'CUST-0004',
    nama: 'Bpk/Ibu Fajar',
    kontak: '085200040004',
    rfm_recency_hari: 20,
    rfm_frequency: 1,
    rfm_monetary: 150000,
    rfm_jeda_hari: null,
    segmen: 'Pelanggan Potensial',
    segmen_sumber: 'kmeans',
    segmen_discored_at: '2026-12-17T10:00:00.000Z',
    cluster: 2,
    rekomendasi_aksi: 'Berikan promo repeat order pertama (diskon cuci kedua).',
  },
  {
    id: 5,
    kode_pelanggan: 'CUST-0005',
    nama: 'Bpk/Ibu Hendra',
    kontak: '085200050005',
    rfm_recency_hari: 390,
    rfm_frequency: 1,
    rfm_monetary: 120000,
    rfm_jeda_hari: null,
    segmen: 'Berisiko Hilang',
    segmen_sumber: 'kmeans',
    segmen_discored_at: '2026-12-17T10:00:00.000Z',
    cluster: 0,
    rekomendasi_aksi: 'Jalankan kampanye win-back & pengingat perawatan AC berkala.',
  },
  {
    id: 6,
    kode_pelanggan: 'CUST-0006',
    nama: 'Citra Baru',
    kontak: '085200060006',
    rfm_recency_hari: -1,
    rfm_frequency: 0,
    rfm_monetary: 0,
    rfm_jeda_hari: null,
    segmen: 'Terdaftar Belum Transaksi',
    segmen_sumber: 'kmeans',
    segmen_discored_at: '2026-12-17T10:00:00.000Z',
    cluster: 3,
    rekomendasi_aksi: 'Kirim pesan onboarding & voucher diskon servis perdana.',
  },
];

describe('AdminRfmSegmentationPanel & AdminAnalytics Engine C RFM Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('menampilkan ke-6 segmen Engine C, format Rupiah, Lifetime RFM note, Belum repeat, dan Belum transaksi', async () => {
    api.get.mockResolvedValueOnce({
      data: SIX_SEGMENT_CUSTOMERS,
      meta: {
        total: 6,
        page: 1,
        limit: 1000,
        rfm_summary: {
          scorer_tier: 'kmeans',
          last_scored_at: '2026-12-17T10:00:00.000Z',
        },
      },
    });

    render(
      <MemoryRouter>
        <AdminRfmSegmentationPanel aiStatus={{ tersedia: true }} />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText(/Basis data: seluruh riwayat transaksi · Lifetime RFM/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Engine C · K-Means \(k=6\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Pembaruan terakhir:/i)).toBeInTheDocument();

    expect(screen.getByText('Bpk/Ibu Ahmad')).toBeInTheDocument();
    expect(screen.getByText('Rp 1.550.000')).toBeInTheDocument();
    expect(screen.getByText('48 hari')).toBeInTheDocument();
    expect(screen.getByText('C5')).toBeInTheDocument();

    // Null-safe rendering untuk pelanggan 1 order & 0 order
    expect(screen.getAllByText('Belum repeat').length).toBeGreaterThanOrEqual(3);
    expect(screen.getByText('Belum transaksi')).toBeInTheDocument();

    // Pastikan ke-6 rekomendasi aksi CRM tampil
    for (const c of SIX_SEGMENT_CUSTOMERS) {
      expect(screen.getByText(c.rekomendasi_aksi)).toBeInTheDocument();
    }
  });

  test('mendukung filter segmen, pencarian, pengurutan kolom, dan paginasi 10 baris per halaman', async () => {
    const twelveCustomers = Array.from({ length: 12 }, (_, idx) => ({
      id: idx + 1,
      kode_pelanggan: `CUST-${String(idx + 1).padStart(4, '0')}`,
      nama: `Pelanggan Uji ${idx + 1}`,
      kontak: `08120000${String(idx + 1).padStart(4, '0')}`,
      rfm_recency_hari: (idx + 1) * 5,
      rfm_frequency: idx + 1,
      rfm_monetary: (idx + 1) * 100000,
      rfm_jeda_hari: idx >= 1 ? 40 : null,
      segmen: idx < 3 ? 'Champions' : 'Pelanggan Loyal',
      segmen_sumber: 'kmeans',
      cluster: idx < 3 ? 5 : 1,
      rekomendasi_aksi: 'Tawarkan paket berkala.',
    }));

    api.get.mockResolvedValueOnce({
      data: twelveCustomers,
      meta: { total: 12, page: 1, limit: 1000 },
    });

    render(
      <MemoryRouter>
        <AdminRfmSegmentationPanel aiStatus={{ tersedia: true }} />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Hal 1 / 2')).toBeInTheDocument();
    // Default sort Monetary DESC: Pelanggan Uji 12 muncul pertama, Pelanggan Uji 1 di halaman 2
    expect(screen.getByText('Pelanggan Uji 12')).toBeInTheDocument();
    expect(screen.queryByText('Pelanggan Uji 1')).not.toBeInTheDocument();

    // Pindah halaman 2
    fireEvent.click(screen.getByRole('button', { name: /Selanjutnya/i }));
    expect(await screen.findByText('Hal 2 / 2')).toBeInTheDocument();
    expect(screen.getByText('Pelanggan Uji 1')).toBeInTheDocument();

    // Klik sort Recency (Hari) -> kembali ke Hal 1 dalam urutan Recency ASC (5 hari dulu)
    fireEvent.click(screen.getByRole('button', { name: /Recency \(Hari\)/i }));
    expect(await screen.findByText('Hal 1 / 2')).toBeInTheDocument();
    expect(screen.getByText('Pelanggan Uji 1')).toBeInTheDocument();

    // Filter Segmen Champions (3 pelanggan)
    const filterGroup = screen.getByRole('group', { name: /Filter Segmen RFM/i });
    fireEvent.click(within(filterGroup).getByRole('button', { name: /Champions/i }));
    expect(screen.getByText(/dari/i).parentElement).toHaveTextContent('3 pelanggan');

    // Pencarian
    fireEvent.change(screen.getByLabelText(/Cari pelanggan di tabel RFM/i), {
      target: { value: 'CUST-0002' },
    });
    expect(screen.getByText('Pelanggan Uji 2')).toBeInTheDocument();
    expect(screen.queryByText('Pelanggan Uji 1')).not.toBeInTheDocument();
  });

  test('tombol Sinkronkan Segmen memanggil POST /admin/segments/run, me-refresh tabel, dan menampilkan status ringkasan', async () => {
    api.get
      .mockResolvedValueOnce({
        data: [SIX_SEGMENT_CUSTOMERS[0]],
        meta: { total: 1, page: 1, limit: 1000, rfm_summary: { scorer_tier: 'quantile' } },
      })
      .mockResolvedValueOnce({
        data: SIX_SEGMENT_CUSTOMERS,
        meta: {
          total: 6,
          page: 1,
          limit: 1000,
          rfm_summary: { scorer_tier: 'kmeans', last_scored_at: '2026-12-17T15:00:00.000Z' },
        },
      });

    api.post.mockResolvedValueOnce({
      total: 6,
      scorer: 'kmeans',
      effective_scorer: 'kmeans',
      fallback_count: 0,
      latency_ms: 84,
    });

    render(
      <MemoryRouter>
        <AdminRfmSegmentationPanel aiStatus={{ tersedia: true }} />
      </MemoryRouter>,
    );

    const syncBtn = await screen.findByRole('button', { name: /Sinkronkan Segmen/i });
    fireEvent.click(syncBtn);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/admin/segments/run', {});
    });

    expect(await screen.findByText(/Sinkronisasi selesai:/i)).toBeInTheDocument();
    expect(screen.getByText(/84 ms/i)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  test('menampilkan banner fallback saat AI-Service offline dan diposisikan tepat di atas Performa AI Assistant (panel ke-2 dari bawah)', async () => {
    api.get.mockImplementation((url) => {
      if (url.includes('/admin/customers')) {
        return Promise.resolve({
          data: [SIX_SEGMENT_CUSTOMERS[0]],
          meta: { total: 1, page: 1, limit: 1000, rfm_summary: { scorer_tier: 'quantile' } },
        });
      }
      if (url.includes('/ai/status')) {
        return Promise.resolve({ tersedia: false, alasan: 'unreachable' });
      }
      if (url.includes('/analytics/summary')) {
        return Promise.resolve({
          booking_total: 10,
          layanan_terpopuler: [],
          workload_teknisi: [],
          insight: [],
        });
      }
      return Promise.resolve({ data: [] });
    });

    const { container } = render(
      <MemoryRouter>
        <AdminAnalytics />
      </MemoryRouter>,
    );

    const rfmPanel = await screen.findByTestId('admin-rfm-segmentation-panel');
    expect(await screen.findByText(/AI-Service sedang offline \/ standby:/i)).toBeInTheDocument();

    // Verifikasi urutan DOM: panel RFM berada tepat sebelum panel terakhir (Performa AI Assistant)
    const rootStack = container.firstElementChild;
    const directPanels = Array.from(rootStack.children);
    const rfmIndex = directPanels.indexOf(rfmPanel);
    expect(rfmIndex).toBeGreaterThan(0);
    expect(rfmIndex).toBe(directPanels.length - 2);
    expect(directPanels[directPanels.length - 1]).toHaveTextContent(/Performa AI Assistant/i);
  });
});
