import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';

const store = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../utils/redisClient.js', () => ({
  getCache: vi.fn(async (key: string) => store.get(key) ?? null),
  setCache: vi.fn(async (key: string, value: unknown) => {
    store.set(key, value);
  }),
}));

vi.mock('../services/sportsService.js', () => ({
  getSportsByCountry: vi.fn(),
  getLiveEvents: vi.fn(),
}));

import sportsRoutes from '../api/routes/sports';
import statsRoutes from '../api/routes/stats';
import { cacheResponse } from '../api/middleware/cacheHandler';
import {
  getSportsByCountry,
  getLiveEvents,
} from '../services/sportsService.js';

const app = express();
app.use('/api/sports', sportsRoutes);
app.use('/api/stats', statsRoutes);

describe('response caching on actual routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.clear();
    vi.mocked(getSportsByCountry).mockResolvedValue([]);
    vi.mocked(getLiveEvents).mockResolvedValue([]);
  });

  it('returns the same 400 when a failing URL is requested twice', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (let i = 0; i < 2; i++) {
        const res = await request(app).get('/api/sports/by-country');
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ error: 'Country parameter required' });
        expect(res.headers['cache-control']).toBe('no-store');
      }
      expect(store.size).toBe(0);
    } finally {
      error.mockRestore();
    }
  });

  it('does not cache a 500 and serves fresh data after recovery', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.mocked(getLiveEvents).mockRejectedValueOnce(new Error('unavailable'));
      const failed = await request(app).get('/api/sports/live');
      expect(failed.status).toBe(500);
      expect(failed.headers['cache-control']).toBe('no-store');
      expect(store.size).toBe(0);

      const recovered = await request(app).get('/api/sports/live');
      expect(recovered.status).toBe(200);
      expect(recovered.body).toEqual([]);
      expect(recovered.headers['cache-control']).toBe('public, max-age=30');

      const cached = await request(app).get('/api/sports/live?unused=1');
      expect(cached.status).toBe(200);
      expect(getLiveEvents).toHaveBeenCalledTimes(2);
    } finally {
      error.mockRestore();
    }
  });

  it('shares a cache entry across country case and unused query parameters', async () => {
    await request(app).get('/api/sports/by-country?country=Spain&x=1');
    await request(app).get('/api/sports/by-country?x=2&country=SPAIN');
    await request(app).get('/api/sports/by-country/?country=spain');
    expect(getSportsByCountry).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(1);

    await request(app).get('/api/sports/by-country?country=France');
    expect(getSportsByCountry).toHaveBeenCalledTimes(2);
    expect(store.size).toBe(2);
  });

  it('keeps Unicode country names distinct', async () => {
    for (const country of ['Côte dIvoire', 'Cote dIvoire', '日本', '韓国']) {
      await request(app).get('/api/sports/by-country').query({ country });
    }
    expect(store.size).toBe(4);
    await request(app)
      .get('/api/sports/by-country')
      .query({ country: 'CÔTE DIVOIRE' });
    expect(store.size).toBe(4);
  });

  it('uses path parameters for sports and separates mounted routes', async () => {
    await request(app).get('/api/sports/by-sport/Football?x=1');
    await request(app).get('/API/sports/by-sport/football?x=2');
    expect(getLiveEvents).toHaveBeenCalledTimes(1);
    expect(store.size).toBe(1);

    const usa = await request(app).get('/api/stats/usa?x=1');
    const india = await request(app).get('/api/stats/india?x=1');
    const usaAgain = await request(app).get('/api/stats/usa?x=2');
    const heatmap = await request(app).get('/api/stats/heatmap/global');
    expect(usa.body.countryCode).toBe('usa');
    expect(india.body.countryCode).toBe('india');
    expect(usaAgain.body).toEqual(usa.body);
    expect(heatmap.body).toEqual({ data: [] });
    expect(store.size).toBe(4);

    await request(app).get('/api/sports/live');
    await request(app).get('/api/stats/live');
    expect(store.size).toBe(6);
  });

  it('does not cache non-200 successful responses', async () => {
    const other = express();
    other.get('/created', cacheResponse(60), (_req, res) => {
      res.status(201).json({ created: true });
    });
    const res = await request(other).get('/created');
    expect(res.status).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(store.size).toBe(0);
  });
});
