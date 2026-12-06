import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword, hashToken, createSessionToken, cookieOptions, isTrustedOrigin } from '../src/auth.js';
import { assertOwnedMedia, assertUploadedMedia, presignUpload, readLocalMedia, saveLocalUpload } from '../src/storage.js';
import { rateLimitKey } from '../src/rate-limit.js';

test('passwords are salted and verify only the matching password', async () => {
  const one = await hashPassword('a-long-demo-password');
  const two = await hashPassword('a-long-demo-password');
  assert.notEqual(one, two);
  assert.equal(await verifyPassword('a-long-demo-password', one), true);
  assert.equal(await verifyPassword('incorrect-password', one), false);
});

test('sessions are opaque and cookies are HttpOnly with SameSite protection', () => {
  const token = createSessionToken();
  assert.equal(token.length >= 40, true);
  assert.notEqual(hashToken(token), token);
  assert.equal(hashToken(token).length, 64);
  const options = cookieOptions();
  assert.equal(options.httpOnly, true);
  assert.equal(options.sameSite, 'lax');
});

test('same-origin checks allow HTTPS deployments with generated hostnames and reject cross-site origins', () => {
  const priorNodeEnv = process.env.NODE_ENV;
  const priorCookieSecure = process.env.COOKIE_SECURE;
  try {
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECURE = 'true';
    const request = { headers: { host: 'jengram-app.onrender.com' } };
    assert.equal(isTrustedOrigin(request, 'https://jengram-app.onrender.com'), true);
    assert.equal(isTrustedOrigin(request, 'http://jengram-app.onrender.com'), false);
    assert.equal(isTrustedOrigin(request, 'https://attacker.example'), false);
    assert.equal(isTrustedOrigin(request, 'https://jengram-app.onrender.com/path'), false);
    assert.equal(isTrustedOrigin(request, 'https://trusted.example', new Set(['https://trusted.example'])), true);
  } finally {
    if (priorNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = priorNodeEnv;
    if (priorCookieSecure === undefined) delete process.env.COOKIE_SECURE; else process.env.COOKIE_SECURE = priorCookieSecure;
  }
});

test('rate limits are isolated by normalized route and HTTP method, not query or resource ID', () => {
  const base = { ip: '203.0.113.8', method: 'GET', routeOptions: { url: '/api/conversations/:id/messages' }, url: '/api/conversations/one/messages?before=1' };
  assert.equal(rateLimitKey(base), '203.0.113.8:GET:/api/conversations/:id/messages');
  assert.equal(rateLimitKey({ ...base, url: '/api/conversations/two/messages?before=2' }), rateLimitKey(base));
  assert.notEqual(rateLimitKey({ ...base, method: 'POST' }), rateLimitKey(base));
  assert.notEqual(rateLimitKey({ ...base, routeOptions: { url: '/api/feed' } }), rateLimitKey(base));
  assert.equal(rateLimitKey({ ...base, routeOptions: undefined }), '203.0.113.8:GET:/api/conversations/one/messages');
});

test('login rate limits isolate accounts sharing one IP and normalize email addresses', () => {
  const login = { ip: '203.0.113.8', method: 'POST', routeOptions: { url: '/api/auth/login' }, url: '/api/auth/login', body: { email: ' Friend@Example.com ' } };
  assert.equal(rateLimitKey(login), '203.0.113.8:POST:/api/auth/login:friend@example.com');
  assert.equal(rateLimitKey({ ...login, body: { email: 'friend@example.com' } }), rateLimitKey(login));
  assert.notEqual(rateLimitKey(login), rateLimitKey({ ...login, body: { email: 'other@example.com' } }));
});

test('uploads enforce file type, size, and user-scoped keys', async () => {
  const user = randomUUID();
  const upload = await presignUpload(user, { contentType: 'image/png', purpose: 'post', size: 68 });
  assert.match(upload.key, new RegExp(`^users/${user}/post/`));
  assert.equal(upload.mode, 'local');
  assert.throws(() => assertOwnedMedia(randomUUID(), upload.key));
  await assert.rejects(() => presignUpload(user, { contentType: 'text/html', purpose: 'post', size: 12 }), /Use a JPG/);
  await assert.rejects(() => presignUpload(user, { contentType: 'image/png', purpose: 'story', size: 51_000_000 }), /under 50 MB/);
});

test('local upload validation and private media path handling', async () => {
  const user = randomUUID();
  const upload = await presignUpload(user, { contentType: 'image/png', purpose: 'post', size: 68 });
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jV9sAAAAASUVORK5CYII=', 'base64');
  await saveLocalUpload(upload.key, 'image/png', png);
  const metadata = await assertUploadedMedia(user, upload.key, 'post', 1_000_000);
  assert.equal(metadata.ContentType, 'image/png');
  assert.deepEqual((await readLocalMedia(upload.key)).body, png);
  await assert.rejects(() => assertUploadedMedia(randomUUID(), upload.key, 'post', 1_000_000), /does not belong/);
  await assert.rejects(() => saveLocalUpload(upload.key.replace(/\.png$/, '.jpg'), 'image/png', png), /does not match/);
});
