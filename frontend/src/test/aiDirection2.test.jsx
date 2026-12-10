import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import EstimatorCard from '../components/landing/EstimatorCard';
import api from '../api';

vi.mock('../api', () => ({
  default: {
    post: vi.fn(),
  },
}));

describe('Arah 2: EstimatorCard Engine B Live Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('Memanggil /ai/estimate dan menampilkan rentang AI Engine B saat tersedia', async () => {
    api.post.mockResolvedValue({
      data: {
        status: 'success',
        estimasi_biaya: 210000,
        estimasi_biaya_formatted: 'Rp 210.000',
        estimasi_rentang_biaya: 'Rp 153.000 - Rp 267.000',
        estimasi_durasi_menit: 95,
        rentang_durasi_menit: '89 - 101 menit',
      },
    });

    render(
      <MemoryRouter>
        <EstimatorCard services={[]} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/ai/estimate',
        expect.objectContaining({
          tipe_customer: 'Rumah Tangga',
          tipe_ac: 'Split Standard',
        })
      );
    });

    expect(await screen.findByText(/89 - 101 menit/i)).toBeTruthy();
  });
});
