import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

vi.mock('../database/connection.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../database/connection.js')>()),
  query: vi.fn(),
}));

import app from '../index';
import { query } from '../database/connection.js';
import { optionalAuthMiddleware } from '../middleware/auth';
import {
  comparePasswords,
  generateTokens,
  hashPassword,
} from '../services/authService';

const user = { userId: 'user-1', email: 'a@example.com', username: 'a' };
const tokens = generateTokens(user) as unknown as Record<string, string>;
const bearer = `Bearer ${tokens.accessToken}`;
const mockQuery = vi.mocked(query);

beforeEach(() => {
  mockQuery.mockReset();
});

describe('protected user routes', () => {
  it.each([
    ['no header', undefined],
    ['another scheme', 'Basic abc'],
    ['a bad token', 'Bearer not-a-token'],
  ])('answers 401 for %s and runs no query', async (_name, header) => {
    const req = request(app).get('/api/user/favorites');
    const res = await (header ? req.set('Authorization', header) : req);

    expect(res.status).toBe(401);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it('returns the favorites of the user in the token', async () => {
    mockQuery.mockResolvedValue([{ sport: 'tennis' }, { sport: 'golf' }]);
    const res = await request(app)
      .get('/api/user/favorites')
      .set('Authorization', bearer);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ favorites: ['tennis', 'golf'] });
    expect(mockQuery.mock.calls[0][1]).toEqual(['user-1']);
  });

  it('adds and removes a favorite for that user only', async () => {
    mockQuery.mockResolvedValue([]);
    const added = await request(app)
      .post('/api/user/favorites/tennis')
      .set('Authorization', bearer);
    const removed = await request(app)
      .delete('/api/user/favorites/tennis')
      .set('Authorization', bearer);

    expect([added.status, removed.status]).toEqual([201, 200]);
    expect(mockQuery.mock.calls.map((c) => c[1])).toEqual([
      ['user-1', 'tennis'],
      ['user-1', 'tennis'],
    ]);
  });

  it('returns watched matches, and 500 when the database fails', async () => {
    mockQuery.mockResolvedValueOnce([{ id: 'm1' }]);
    const ok = await request(app)
      .get('/api/user/watched')
      .set('Authorization', bearer);
    mockQuery.mockRejectedValueOnce(new Error('down'));
    const failed = await request(app)
      .get('/api/user/watched')
      .set('Authorization', bearer);

    expect(ok.body).toEqual({ matches: [{ id: 'm1' }] });
    expect(failed.status).toBe(500);
  });
});

describe('optionalAuthMiddleware', () => {
  it('sets the user only for a valid token and always continues', () => {
    for (const [authorization, userId] of [
      [bearer, 'user-1'],
      ['Bearer not-a-token', undefined],
      [undefined, undefined],
    ]) {
      const req = { headers: { authorization } } as any;
      const next = vi.fn();
      optionalAuthMiddleware(req, {} as any, next);

      expect(req.user?.userId).toBe(userId);
      expect(next).toHaveBeenCalledOnce();
    }
  });
});

describe('password hashing', () => {
  it('accepts the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct horse');

    expect(await comparePasswords('correct horse', hash)).toBe(true);
    expect(await comparePasswords('wrong', hash)).toBe(false);
  });

  it('still accepts a hash made by another bcrypt version', async () => {
    // Published bcrypt test vector for the password "U*U".
    const stored =
      '$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW';

    expect(await comparePasswords('U*U', stored)).toBe(true);
  });
});
