import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractBearerToken,
  generateBearerToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './lib/auth.ts';
import { consumeSseTicket, createSseTicket } from './lib/events.ts';

test('auth utilities generate, hash, and verify passwords and tokens', () => {
  const pwHash = hashPassword('secret123');
  assert.equal(verifyPassword('secret123', pwHash), true);
  assert.equal(verifyPassword('wrong', pwHash), false);

  const token = generateBearerToken('twg_eval_');
  assert.equal(token.startsWith('twg_eval_'), true);
  assert.equal(hashToken(token).length, 64);

  assert.equal(extractBearerToken(`Bearer ${token}`), token);
  assert.equal(extractBearerToken('Basic abc'), null);
});

test('SSE tickets are single-use and scoped to userId', () => {
  const ticket = createSseTicket('user-123', 5000);
  assert.equal(consumeSseTicket(ticket), 'user-123');
  assert.equal(consumeSseTicket(ticket), null);
});
