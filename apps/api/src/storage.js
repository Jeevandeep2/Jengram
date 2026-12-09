import './env.js';
import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { mkdir, stat, readFile, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import { dirname, extname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const env = process.env;
export const useS3 = env.STORAGE_DRIVER === 's3';
const localRoot = resolve(env.LOCAL_MEDIA_DIR || fileURLToPath(new URL('../storage/files', import.meta.url)));
export const s3 = new S3Client({
  region: env.S3_REGION || 'us-east-1',
  endpoint: env.S3_ENDPOINT || undefined,
  forcePathStyle: env.S3_FORCE_PATH_STYLE === undefined ? Boolean(env.S3_ENDPOINT) : env.S3_FORCE_PATH_STYLE === 'true',
  credentials: env.S3_ACCESS_KEY ? { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY } : undefined,
});
const privateS3 = new S3Client({
  region: env.S3_REGION || 'us-east-1', endpoint: env.S3_ENDPOINT || undefined,
  forcePathStyle: env.S3_FORCE_PATH_STYLE === undefined ? Boolean(env.S3_ENDPOINT) : env.S3_FORCE_PATH_STYLE === 'true',
  credentials: env.S3_ACCESS_KEY ? { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY } : undefined,
});

const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'video/mp4', 'video/webm', 'application/octet-stream']);
const extensionTypes = { '.jpg':'image/jpeg','.jpeg':'image/jpeg','.png':'image/png','.webp':'image/webp','.avif':'image/avif','.mp4':'video/mp4','.webm':'video/webm','.bin':'application/octet-stream' };
const encodedMediaPath = key => key.split('/').map(encodeURIComponent).join('/');
export const publicMediaUrl = key => env.S3_PUBLIC_URL
  ? `${env.S3_PUBLIC_URL.replace(/\/$/, '')}/${encodedMediaPath(key)}`
  : `/media/${encodedMediaPath(key)}`;
export const mediaUrl = key => useS3 ? publicMediaUrl(key) : `/media/${encodedMediaPath(key)}`;
function localFile(key) {
  const path = resolve(localRoot, key);
  const rel = relative(localRoot, path);
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw Object.assign(new Error('Invalid media key.'), { statusCode: 400 });
  return path;
}

export async function presignUpload(userId, { contentType, purpose, size }) {
  if (!allowedTypes.has(contentType) || (contentType === 'application/octet-stream' && purpose !== 'message')) throw Object.assign(new Error('Use a JPG, PNG, WebP, AVIF, MP4, or WebM file.'), { statusCode: 400 });
  if (purpose === 'avatar' && !contentType.startsWith('image/')) throw Object.assign(new Error('Profile pictures must be images.'), { statusCode: 400 });
  if (purpose === 'story' && !contentType.startsWith('image/')) throw Object.assign(new Error('Stories must be images.'), { statusCode: 400 });
  const maxBytes = purpose === 'avatar' ? 8_000_000 : purpose === 'message' ? 15_000_000 : 50_000_000;
  if (!Number.isSafeInteger(size) || size < 1 || size > maxBytes) throw Object.assign(new Error(`Choose a file under ${Math.round(maxBytes / 1_000_000)} MB.`), { statusCode: 400 });
  const extension = contentType === 'application/octet-stream' ? 'bin' : contentType.split('/')[1].replace('jpeg', 'jpg');
  const key = `users/${userId}/${purpose}/${randomUUID()}.${extension}`;
  // Browsers can't PUT straight to the bucket (no CORS on Railway buckets), so uploads go through the API.
  return { key, uploadUrl: `/api/uploads/local?key=${encodeURIComponent(key)}&contentType=${encodeURIComponent(contentType)}`, mediaUrl: mediaUrl(key), mode: useS3 ? 'proxy' : 'local', requiredHeaders: { 'Content-Type': 'application/octet-stream' } };
}

export function assertOwnedMedia(userId, key) {
  if (typeof key !== 'string' || !key.startsWith(`users/${userId}/`) || key.length > 512 || key.includes('..')) {
    throw Object.assign(new Error('That media upload does not belong to your account.'), { statusCode: 400 });
  }
}

export async function assertUploadedMedia(userId, key, purpose, maxBytes) {
  const expectedPurpose = purpose === 'post' ? ['post'] : [purpose];
  if (typeof key !== 'string' || !expectedPurpose.some(value => key.startsWith(`users/${userId}/${value}/`))) throw Object.assign(new Error('That media upload does not belong to your account.'), { statusCode: 400 });
  const isPrivate = purpose === 'message';
  const imageOnly = purpose === 'avatar' || purpose === 'story';
  if (!useS3) {
    try {
      const info = await stat(localFile(key));
      if (!info.isFile() || !info.size || info.size > maxBytes) throw Object.assign(new Error('The uploaded file is too large.'), { statusCode: 400 });
      const contentType = extensionTypes[extname(key).toLowerCase()];
      if (!contentType || (imageOnly && !contentType.startsWith('image/')) || (purpose === 'message' && !contentType.startsWith('image/') && contentType !== 'application/octet-stream')) throw Object.assign(new Error('This media type is not allowed for that upload.'), { statusCode: 400 });
      return { ContentLength: info.size, ContentType: contentType };
    } catch (error) {
      if (error.statusCode) throw error;
      throw Object.assign(new Error('Finish uploading the file before sharing it.'), { statusCode: 400 });
    }
  }
  const bucket = isPrivate ? (env.S3_PRIVATE_BUCKET || env.S3_BUCKET || 'jengram-private') : (env.S3_BUCKET || 'jengram-media');
  const client = isPrivate ? privateS3 : s3;
  try {
    const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    if (!result.ContentLength || result.ContentLength > maxBytes) throw Object.assign(new Error('The uploaded file is too large.'), { statusCode: 400 });
    if ((imageOnly && result.ContentType && !result.ContentType.startsWith('image/')) || (purpose === 'message' && result.ContentType && !result.ContentType.startsWith('image/') && result.ContentType !== 'application/octet-stream')) throw Object.assign(new Error('This media type is not allowed for that upload.'), { statusCode: 400 });
    return result;
  } catch (error) {
    if (error.statusCode) throw error;
    throw Object.assign(new Error('Finish uploading the file before sharing it.'), { statusCode: 400 });
  }
}

export async function privateMediaUrl(key) {
  if (!useS3) return `/api/messages/media?key=${encodeURIComponent(key)}`;
  return getSignedUrl(privateS3, new GetObjectCommand({ Bucket: env.S3_PRIVATE_BUCKET || env.S3_BUCKET || 'jengram-private', Key: key }), { expiresIn: 300 });
}

export async function readMedia(key) {
  if (typeof key !== 'string' || key.length > 512 || key.includes('..') || key.includes('\\') || key.split('/')[2] === 'message') {
    throw Object.assign(new Error('Media not found.'), { statusCode: 404 });
  }
  if (!useS3) return readLocalMedia(key);
  const mime = extensionTypes[extname(key).toLowerCase()];
  if (!mime) throw Object.assign(new Error('Media not found.'), { statusCode: 404 });
  try {
    const result = await s3.send(new GetObjectCommand({ Bucket: env.S3_BUCKET || 'jengram-media', Key: key }));
    return { body: result.Body, mime: result.ContentType || mime };
  } catch (error) {
    if (error.$metadata?.httpStatusCode === 404 || error.name === 'NoSuchKey' || error.name === 'NotFound') {
      throw Object.assign(new Error('Media not found.'), { statusCode: 404 });
    }
    throw error;
  }
}

export async function saveLocalUpload(key, contentType, body) {
  const allowed = new Set(['image/jpeg','image/png','image/webp','image/avif','video/mp4','video/webm','application/octet-stream']);
  if (!allowed.has(contentType)) throw Object.assign(new Error('Unsupported media type.'), { statusCode: 415 });
  if (extensionTypes[extname(key).toLowerCase()] !== contentType) throw Object.assign(new Error('The file type does not match its upload.'), { statusCode: 415 });
  if (useS3) {
    const isPrivate = key.split('/')[2] === 'message';
    const bucket = isPrivate ? (env.S3_PRIVATE_BUCKET || env.S3_BUCKET || 'jengram-private') : (env.S3_BUCKET || 'jengram-media');
    await (isPrivate ? privateS3 : s3).send(new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: contentType, Body: body, ContentLength: body.length }));
    return;
  }
  const destination = localFile(key);
  await mkdir(dirname(destination), { recursive: true });
  await new Promise((resolvePromise, reject) => {
    const output = createWriteStream(destination, { flags: 'wx' });
    output.once('error', reject); output.once('finish', resolvePromise); output.end(body);
  });
}

export async function ensureCuratedMedia(key, contentType, body) {
  if (extensionTypes[extname(key).toLowerCase()] !== contentType) throw new Error('Invalid curated media type.');
  if (useS3) {
    const bucket = env.S3_BUCKET || 'jengram-media';
    try { await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); return; }
    catch (error) { if (error.name !== 'NotFound' && error.$metadata?.httpStatusCode !== 404) throw error; }
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType, CacheControl: 'public, max-age=31536000, immutable' }));
    return;
  }
  const destination = localFile(key);
  try { const info = await stat(destination); if (info.isFile() && info.size) return; }
  catch { /* copy the bundled asset below */ }
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, body, { flag: 'wx' }).catch(error => { if (error.code !== 'EEXIST') throw error; });
}

export async function readLocalMedia(key) {
  const path = localFile(key);
  const mime = extensionTypes[extname(key).toLowerCase()];
  if (!mime) throw Object.assign(new Error('Media not found.'), { statusCode: 404 });
  try { return { body: await readFile(path), mime }; }
  catch { throw Object.assign(new Error('Media not found.'), { statusCode: 404 }); }
}
