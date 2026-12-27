import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createApp } from './index.ts';
import { isRoleAllowed, resolveUserRole } from './middleware/rbac.ts';

describe('server API integration & RBAC', () => {
  let server: Server;
  let baseUrl = '';

  before(async () => {
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('GET /api/health returns 200 with security headers and readiness flags', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('x-powered-by'), null);

    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(typeof body.geminiConfigured, 'boolean');
    assert.equal(typeof body.databaseConfigured, 'boolean');
    assert.equal(typeof body.authDomainRestriction, 'boolean');
    assert.equal(typeof body.model, 'string');
  });

  it('protects authenticated routes with 401 when Bearer token is missing', async () => {
    const aiRes = await fetch(`${baseUrl}/api/ai/extract-document`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(aiRes.status, 401);

    const invGetRes = await fetch(`${baseUrl}/api/inventory`);
    assert.equal(invGetRes.status, 401);

    const invPostRes = await fetch(`${baseUrl}/api/inventory/transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(invPostRes.status, 401);

    const meRes = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(meRes.status, 401);
  });

  it('enforces RBAC role allowlists and env bootstrap resolution', async () => {
    assert.equal(isRoleAllowed('Administrator', ['Administrator', 'Reviewer / Supervisor']), true);
    assert.equal(
      isRoleAllowed('Reviewer / Supervisor', ['Administrator', 'Reviewer / Supervisor']),
      true
    );
    assert.equal(
      isRoleAllowed('Operator / Receiver', ['Administrator', 'Reviewer / Supervisor']),
      false
    );

    const prevAdmin = process.env.ADMIN_EMAILS;
    const prevReviewer = process.env.REVIEWER_EMAILS;
    process.env.ADMIN_EMAILS = 'boss@example.com';
    process.env.REVIEWER_EMAILS = 'lead@example.com';
    try {
      assert.equal(await resolveUserRole('boss@example.com'), 'Administrator');
      assert.equal(await resolveUserRole('LEAD@EXAMPLE.COM'), 'Reviewer / Supervisor');
      assert.equal(await resolveUserRole('staff@example.com'), 'Operator / Receiver');
    } finally {
      if (prevAdmin === undefined) delete process.env.ADMIN_EMAILS;
      else process.env.ADMIN_EMAILS = prevAdmin;
      if (prevReviewer === undefined) delete process.env.REVIEWER_EMAILS;
      else process.env.REVIEWER_EMAILS = prevReviewer;
    }
  });
});
