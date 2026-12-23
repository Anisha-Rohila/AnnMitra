import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setSession } from '../../stores/authStore.js';
import { mockApi, userFixture } from '../../test/mockApi.js';
import {
  cancelDonation,
  createDonation,
  fetchMyDonations,
  newSubmissionKey,
} from './donationsApi.js';

beforeEach(() => {
  vi.unstubAllGlobals();
  setSession({ accessToken: 'tok', user: userFixture() });
});

const photo = () => new File([new Uint8Array([1, 2, 3])], 'p.jpg', { type: 'image/jpeg' });

describe('donationsApi', () => {
  it('makes keys the server accepts, different each time', () => {
    const a = newSubmissionKey();
    expect(a).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(newSubmissionKey()).not.toBe(a);
  });

  it('sends the same key on every retry of one submission, as multipart', async () => {
    let attempts = 0;
    const { calls } = mockApi({
      'POST /donations': () => {
        attempts += 1;
        if (attempts === 1) return new Response('{}', { status: 503 });
        return { status: 200, body: { donation: { id: 'd1' }, replayed: true } };
      },
    });
    const key = newSubmissionKey();
    const submission = { data: { servings: 10 }, photos: [photo()], key };
    await expect(createDonation(submission)).rejects.toMatchObject({ status: 503 });
    const res = await createDonation(submission);
    expect(res.replayed).toBe(true);
    expect(calls.map((c) => c.headers['Idempotency-Key'])).toEqual([key, key]);
    // mockApi flattens FormData into an object of its entries.
    expect(JSON.parse(calls[0].body.data)).toEqual({ servings: 10 });
    expect(calls[0].body.photos).toBeInstanceOf(File);
    expect(calls[0].headers['Content-Type']).toBeUndefined();
  });

  it('refuses to post without a valid key, sending nothing', async () => {
    const { calls } = mockApi({});
    for (const key of [undefined, '', 'short', 'has space 123', { $ne: 1 }]) {
      await expect(createDonation({ data: {}, photos: [], key })).rejects.toThrow(TypeError);
    }
    expect(calls).toHaveLength(0);
  });

  it('surfaces a reused key as IDEMPOTENCY_KEY_REUSED', async () => {
    mockApi({
      'POST /donations': { status: 409, body: { error: { code: 'IDEMPOTENCY_KEY_REUSED' } } },
    });
    await expect(
      createDonation({ data: {}, photos: [photo()], key: newSubmissionKey() }),
    ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('lists with page and status, and cancels with an encoded id', async () => {
    const { calls } = mockApi({
      'GET /donations/mine': { body: { items: [] } },
      'POST /donations/a%2Fb/cancel': { body: { donation: {} } },
    });
    await fetchMyDonations();
    await fetchMyDonations({ page: 2, status: 'listed' });
    await cancelDonation('a/b', 'Plans changed');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /donations/mine',
      'GET /donations/mine?page=2&status=listed',
      'POST /donations/a%2Fb/cancel',
    ]);
    expect(calls[2].body).toEqual({ reason: 'Plans changed' });
  });

  it('records when each list response arrived, with its server time', async () => {
    let serverTime = '2026-12-23T12:00:00.000Z';
    mockApi({ 'GET /donations/mine': () => ({ body: { items: [], serverTime } }) });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      expect(await fetchMyDonations()).toEqual({ items: [], serverTime, receivedAt: 1_000 });
      // A reload gets its own arrival time, never the first one.
      serverTime = '2026-12-23T12:10:00.000Z';
      clock.mockReturnValue(601_000);
      expect(await fetchMyDonations()).toEqual({ items: [], serverTime, receivedAt: 601_000 });
    } finally {
      clock.mockRestore();
    }
  });
});
