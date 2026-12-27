import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { signAuthToken, verifyAuthToken } from '../auth/jwt.js';
import { requireAdmin, requireAuth, type AuthenticatedRequest } from '../auth/middleware.js';
import type { Response } from 'express';

function createMockRes() {
  const res: { statusCode: number; body: unknown; status: (c: number) => typeof res; json: (b: unknown) => typeof res } = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('auth and role guards', () => {
  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('secret123');
    expect(hash).toContain(':');
    expect(await verifyPassword('secret123', hash)).toBe(true);
    expect(await verifyPassword('wrongpass', hash)).toBe(false);
  });

  it('signs and verifies HS256 JWTs preserving role', () => {
    const token = signAuthToken({
      sub: 'user-1',
      email: 'fan@krikbuzz.live',
      name: 'Fan',
      role: 'fan',
    });
    const payload = verifyAuthToken(token);
    expect(payload.sub).toBe('user-1');
    expect(payload.role).toBe('fan');
  });

  it('returns 401 when Bearer token is missing or invalid', () => {
    const req = { headers: {} } as AuthenticatedRequest;
    const res = createMockRes();
    let nextCalled = false;

    requireAuth(req, res as unknown as Response, () => {
      nextCalled = true;
    });

    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(401);
  });

  it('returns 403 for fan role and allows admin role on requireAdmin', () => {
    const fanToken = signAuthToken({
      sub: 'u1',
      email: 'fan@krikbuzz.live',
      name: 'Fan',
      role: 'fan',
    });
    const adminToken = signAuthToken({
      sub: 'u2',
      email: 'admin@krikbuzz.live',
      name: 'Admin',
      role: 'admin',
    });

    const fanReq = { headers: { authorization: `Bearer ${fanToken}` } } as AuthenticatedRequest;
    const fanRes = createMockRes();
    let fanPassed = false;
    requireAuth(fanReq, fanRes as unknown as Response, () => {
      requireAdmin(fanReq, fanRes as unknown as Response, () => {
        fanPassed = true;
      });
    });
    expect(fanPassed).toBe(false);
    expect(fanRes.statusCode).toBe(403);

    const adminReq = { headers: { authorization: `Bearer ${adminToken}` } } as AuthenticatedRequest;
    const adminRes = createMockRes();
    let adminPassed = false;
    requireAuth(adminReq, adminRes as unknown as Response, () => {
      requireAdmin(adminReq, adminRes as unknown as Response, () => {
        adminPassed = true;
      });
    });
    expect(adminPassed).toBe(true);
  });
});
