import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { pg } from './database.mjs';
import { MAX_PASSWORD_LENGTH } from '../lib/admin/password.mjs';
import { POST } from '../app/api/mobile/v1/auth/password/route.js';
after(() => pg.close());
test('password login rejects oversized passwords instead of authenticating a truncated prefix', async () => {
  const response = await POST(new Request('http://localhost/api/mobile/v1/auth/password', {
    method: 'POST', headers: {'content-type': 'application/json'},
    body: JSON.stringify({phone: '+2348010000001', password: 'a'.repeat(MAX_PASSWORD_LENGTH + 1)}),
  }));
  assert.equal(response.status, 422);
  assert.equal((await response.json()).error, 'That password is too long.');
});
