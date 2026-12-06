import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const keys = ['STORAGE_DRIVER', 'S3_ENDPOINT', 'S3_REGION', 'S3_BUCKET', 'S3_PRIVATE_BUCKET', 'S3_ACCESS_KEY', 'S3_SECRET_KEY', 'S3_PUBLIC_URL', 'S3_FORCE_PATH_STYLE'];
const previous = new Map(keys.map(key => [key, process.env[key]]));
Object.assign(process.env, {
  STORAGE_DRIVER: 's3',
  S3_ENDPOINT: 'https://t3.storageapi.dev',
  S3_REGION: 'auto',
  S3_BUCKET: 'jengram-media-a1b2c3',
  S3_PRIVATE_BUCKET: '',
  S3_ACCESS_KEY: 'test-access-key',
  S3_SECRET_KEY: 'test-secret-key-for-local-signing-only',
  S3_PUBLIC_URL: '',
  S3_FORCE_PATH_STYLE: 'false',
});

const storage = await import(`../src/storage.js?railway-test=${randomUUID()}`);

after(() => {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

test('private Railway bucket uses virtual-hosted presigned upload and proxied public media URLs', async () => {
  const userId = randomUUID();
  const upload = await storage.presignUpload(userId, { contentType: 'image/png', purpose: 'post', size: 256 });
  assert.equal(upload.mode, 's3');
  assert.match(new URL(upload.uploadUrl).hostname, /^jengram-media-a1b2c3\.t3\.storageapi\.dev$/);
  assert.equal(upload.mediaUrl, `/media/${upload.key.split('/').map(encodeURIComponent).join('/')}`);
  assert.deepEqual(upload.requiredHeaders, { 'Content-Type': 'image/png' });
});

test('a single Railway bucket also signs encrypted message media privately', async () => {
  const userId = randomUUID();
  const upload = await storage.presignUpload(userId, { contentType: 'application/octet-stream', purpose: 'message', size: 512 });
  const signedReadUrl = await storage.privateMediaUrl(upload.key);
  const parsed = new URL(signedReadUrl);
  assert.equal(parsed.hostname, 'jengram-media-a1b2c3.t3.storageapi.dev');
  assert.match(parsed.searchParams.get('X-Amz-Signature') || '', /^[a-f0-9]{64}$/);
  assert.equal(upload.mediaUrl, `/media/${upload.key.split('/').map(encodeURIComponent).join('/')}`);
});

test('public media reader rejects private message objects and path traversal', async () => {
  await assert.rejects(() => storage.readMedia('users/user/message/private.bin'), { statusCode: 404 });
  await assert.rejects(() => storage.readMedia('demo/../private.jpg'), { statusCode: 404 });
});
