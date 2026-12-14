const aiClient = require('../src/services/aiClient');

describe('aiClient v3.0.0 API Contract', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  test('Opsi 2: ragIndex dan ragAnswer sudah dihapus dari aiClient', () => {
    expect(aiClient.ragIndex).toBeUndefined();
    expect(aiClient.ragAnswer).toBeUndefined();
  });

  test('segment() memanggil POST /segment dan mengembalikan hasil klaster', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'success',
        cluster: 5,
        segmen: 'Champions',
        rekomendasi_aksi: 'Prioritaskan jadwal teknisi.',
      }),
    });

    const payload = {
      recency_hari: 5,
      frequency_total_order: 12,
      monetary_total_kotor: 2400000,
      rata_rata_jeda_order_hari: 20,
    };
    const res = await aiClient.segment(payload);

    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/segment$/);
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual(payload);
    expect(res.segmen).toBe('Champions');
  });

  test('resetSession() memanggil POST /chat/reset dengan session_id', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ session_id: 'sess-123', reset: true, had_previous_session: true }),
    });

    const res = await aiClient.resetSession('sess-123');
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/chat\/reset$/);
    expect(JSON.parse(init.body)).toEqual({ session_id: 'sess-123' });
    expect(res.reset).toBe(true);
  });

  test('chat() meneruskan order_context dan reset_session bila diberikan', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'success', reply: 'Halo', intent: 'tanya_status' }),
    });

    const orderCtx = { found: true, order_id: 'ORD-1', status_pekerjaan: 'On Progress' };
    await aiClient.chat('cek order', 'user-99', { orderContext: orderCtx, resetSession: true });

    const [, init] = global.fetch.mock.calls[0];
    const body = JSON.parse(init.body);
    expect(body).toEqual({
      message: 'cek order',
      session_id: 'user-99',
      order_context: orderCtx,
      reset_session: true,
    });
  });

  test('Melempar 503 invalid_response jika server mengembalikan non-JSON (data === null)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token < in JSON');
      },
    });

    await expect(aiClient.health()).rejects.toMatchObject({
      status: 503,
      detail: { reason: 'invalid_response' },
    });
  });
});
