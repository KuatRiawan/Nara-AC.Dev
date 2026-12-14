const request = require('supertest');

jest.mock('../src/services/aiClient', () => ({
  predictIntent: jest.fn(),
  chat: jest.fn(),
  resetSession: jest.fn(),
  estimate: jest.fn(),
  segment: jest.fn(),
  health: jest.fn(),
}));

jest.mock('../src/services/bookingService', () => ({
  getOps: jest.fn(),
  getAvailability: jest.fn(),
  publicStatusByCode: jest.fn(),
}));

jest.mock('../src/db/pool', () => ({
  query: jest.fn().mockResolvedValue({ rows: [] }),
}));

const { createApp } = require('../src/app');
const app = createApp();
const aiClient = require('../src/services/aiClient');
const bookingService = require('../src/services/bookingService');
const chatService = require('../src/services/chatService');

describe('Arah 1: Reset Session & Live order_context Integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('POST /api/v1/ai/reset meneruskan conversationId ke aiClient.resetSession()', async () => {
    aiClient.resetSession.mockResolvedValue({
      session_id: 'conv-abc-123',
      reset: true,
      had_previous_session: true,
    });

    const res = await request(app)
      .post('/api/v1/ai/reset')
      .send({ conversationId: 'conv-abc-123' });

    expect(res.status).toBe(200);
    expect(aiClient.resetSession).toHaveBeenCalledWith('conv-abc-123');
    expect(res.body.reset).toBe(true);
  });

  test('handleChat mengambil order_context dari PostgreSQL dan meneruskannya ke aiClient.chat()', async () => {
    bookingService.publicStatusByCode.mockResolvedValue({
      kode_booking: 'AC-2345',
      status: 'On Progress',
      layanan: 'Cuci AC Standard',
      jadwal_mulai: '2026-12-10T09:00:00Z',
      status_pembayaran: 'paid',
    });
    aiClient.chat.mockResolvedValue({
      status: 'success',
      reply: 'Order AC-2345 sedang On Progress.',
      intent: 'tanya_status',
      confidence: 0.95,
      model_version: '3.0.0',
    });

    const out = await chatService.handleChat('cek status AC-2345 dong', 'conv-user-1');

    expect(bookingService.publicStatusByCode).toHaveBeenCalledWith('AC-2345');
    expect(aiClient.chat).toHaveBeenCalledWith(
      'cek status AC-2345 dong',
      'conv-user-1',
      expect.objectContaining({
        orderContext: expect.objectContaining({
          found: true,
          order_id: 'AC-2345',
          status_pekerjaan: 'On Progress',
          jenis_layanan: 'Cuci AC Standard',
        }),
      }),
    );
    expect(out.jawaban).toContain('AC-2345');
  });
});
