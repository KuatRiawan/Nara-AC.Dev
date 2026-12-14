import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AdminCustomers from '../pages/admin/AdminCustomers';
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

describe('Arah 2: AdminCustomers Engine C Live Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('Tombol Analisis AI CRM memanggil /ai/segment dan menampilkan segmen Engine C', async () => {
    api.get.mockImplementation((url) => {
      if (url.startsWith('/admin/customers/1')) {
        return Promise.resolve({
          data: {
            id: 1,
            nama: 'Budi Santoso',
            kontak: '08123456789',
            alamat: 'Jl. Merdeka No. 1',
            total_belanja: 2400000,
            ac_units: [],
            bookings: [
              { id: 10, jadwal_mulai: '2026-12-01', total_harga: 1200000 },
              { id: 11, jadwal_mulai: '2026-12-05', total_harga: 1200000 },
            ],
            feedbacks: [],
          },
        });
      }
      return Promise.resolve({
        data: {
          data: [{ id: 1, nama: 'Budi Santoso', kontak: '08123456789', total_ac: 0, total_booking: 2 }],
        },
      });
    });

    api.post.mockResolvedValue({
      data: {
        status: 'success',
        cluster: 5,
        segmen: 'Champions',
        rekomendasi_aksi: 'Prioritaskan jadwal teknisi & tawarkan program loyalti VIP.',
      },
    });

    render(
      <MemoryRouter initialEntries={['/admin/customers?id=1']}>
        <AdminCustomers />
      </MemoryRouter>
    );

    const btn = await screen.findByRole('button', { name: /Analisis AI CRM/i });
    fireEvent.click(btn);

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/ai/segment',
        expect.objectContaining({
          frequency_total_order: 2,
          monetary_total_kotor: 2400000,
        })
      );
    });

    expect(await screen.findByText(/Champions \(Cluster 5\)/i)).toBeTruthy();
  });
});
