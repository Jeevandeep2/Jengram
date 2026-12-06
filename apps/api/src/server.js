import './env.js';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { authenticate, cookieName, cookieOptions, createSessionToken, hashPassword, hashToken, requireSameOrigin, sessionExpiry, verifyPassword } from './auth.js';
import { rateLimitKey } from './rate-limit.js';
import { assertOwnedMedia, assertUploadedMedia, presignUpload, privateMediaUrl, mediaUrl, readLocalMedia, saveLocalUpload, ensureCuratedMedia, useS3 } from './storage.js';

const { Pool } = pg;
const onVercel = Boolean(process.env.VERCEL);
const realtimeSockets = !onVercel;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: onVercel ? 3 : 15, idleTimeoutMillis: onVercel ? 10000 : 30000 });
const app = Fastify({ logger: true, bodyLimit: 1024 * 1024, trustProxy: process.env.TRUST_PROXY === 'true' || onVercel });
const socketsByUser = new Map();
const adminEmails = new Set((process.env.ADMIN_EMAILS || '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean));
const webOrigins = new Set((process.env.WEB_ORIGIN || 'http://localhost:5173').split(',').map(origin => origin.trim()).filter(Boolean));
for (const host of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL, process.env.VERCEL_PROJECT_PRODUCTION_URL]) if (host) webOrigins.add(`https://${host}`);

await app.register(cookie);
await app.register(cors, { origin: (origin, callback) => callback(null, !origin || webOrigins.has(origin)), credentials: true });
await app.register(rateLimit, { max: Number(process.env.API_RATE_LIMIT_MAX || 240), timeWindow: '1 minute', keyGenerator: rateLimitKey, hook: 'preHandler' });
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
if (realtimeSockets) await app.register(websocket, { options: { maxPayload: 65536 } });
app.decorate('db', pool);
app.setErrorHandler((error, request, reply) => {
  request.log.error(error);
  const code = error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
  reply.code(code).send({ error: code === 500 ? 'Something went wrong. Please try again.' : error.message });
});

const auth = { preHandler: [authenticate] };
const stateful = { preHandler: [requireSameOrigin, authenticate] };
async function requireAdmin(request, reply) { if (!request.user?.isAdmin) return reply.code(403).send({ error: 'Administrator access required.' }); }
const adminAuth = { preHandler: [authenticate, requireAdmin] };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const usernamePattern = /^[a-z0-9_]{3,24}$/;
const publicUser = row => row && ({ id: row.id, username: row.username, displayName: row.displayName, bio: row.bio, website: row.website || '', isPrivate: Boolean(row.isPrivate), isAdmin: Boolean(row.isAdmin), avatarUrl: row.avatarKey ? mediaUrl(row.avatarKey) : null });

async function createSession(userId, reply) {
  const token = createSessionToken();
  await pool.query('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), userId, sessionExpiry()]);
  reply.setCookie(cookieName, token, cookieOptions());
}

const postSelect = `SELECT p.id, p.user_id AS "userId", p.media_key AS "mediaKey", p.poster_key AS "posterKey", p.media_type AS "mediaType", p.caption,
  p.created_at AS "createdAt", u.username, u.display_name AS "displayName", u.avatar_key AS "avatarKey",
  (SELECT count(*)::int FROM likes l WHERE l.post_id=p.id) AS "likeCount",
  (SELECT count(*)::int FROM comments c WHERE c.post_id=p.id) AS "commentCount",
  EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=$1) AS "likedByMe",
  EXISTS(SELECT 1 FROM saved_posts s WHERE s.post_id=p.id AND s.user_id=$1) AS "savedByMe"
  FROM posts p JOIN users u ON u.id=p.user_id`;
const shapePost = row => ({ ...row, mediaUrl: mediaUrl(row.mediaKey), posterUrl: row.posterKey ? mediaUrl(row.posterKey) : null, author: { id: row.userId, username: row.username, displayName: row.displayName, avatarUrl: row.avatarKey ? mediaUrl(row.avatarKey) : null } });

app.get('/health', async (_request, reply) => {
  await pool.query('SELECT 1');
  return reply.send({ status: 'ok', service: 'jengram-api' });
});

app.post('/api/auth/register', { config: { rateLimit: { max: Number(process.env.AUTH_REGISTER_RATE_LIMIT_MAX || 8), timeWindow: '1 hour' } }, preHandler: [requireSameOrigin] }, async (request, reply) => {
  const { email, username, displayName, password } = request.body || {};
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const normalizedUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
  if (!emailPattern.test(normalizedEmail) || normalizedEmail.length > 254) return reply.code(400).send({ error: 'Enter a valid email address.' });
  if (!usernamePattern.test(normalizedUsername)) return reply.code(400).send({ error: 'Username must be 3–24 characters using letters, numbers, and underscores.' });
  if (typeof displayName !== 'string' || displayName.trim().length < 1 || displayName.trim().length > 60) return reply.code(400).send({ error: 'Your display name must be 1–60 characters.' });
  if (typeof password !== 'string' || password.length < 10 || password.length > 128) return reply.code(400).send({ error: 'Choose a password between 10 and 128 characters.' });
  const passwordHash = await hashPassword(password);
  try {
  const isAdmin = adminEmails.has(normalizedEmail);
  const { rows } = await pool.query('INSERT INTO users(email, username, display_name, password_hash,is_admin) VALUES ($1,$2,$3,$4,$5) RETURNING id,email,username,display_name AS "displayName",bio,website,is_private AS "isPrivate",is_admin AS "isAdmin",avatar_key AS "avatarKey"', [normalizedEmail, normalizedUsername, displayName.trim(), passwordHash, isAdmin]);
    await createSession(rows[0].id, reply);
    return reply.code(201).send({ user: publicUser(rows[0]) });
  } catch (error) {
    if (error.code === '23505') return reply.code(409).send({ error: 'That email or username is already in use.' });
    throw error;
  }
});

app.post('/api/auth/login', { config: { rateLimit: { max: Number(process.env.AUTH_LOGIN_RATE_LIMIT_MAX || 10), timeWindow: '15 minutes' } }, preHandler: [requireSameOrigin] }, async (request, reply) => {
  const { email, password } = request.body || {};
  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const { rows } = await pool.query('SELECT id,email,username,display_name AS "displayName",bio,website,is_private AS "isPrivate",is_admin AS "isAdmin",avatar_key AS "avatarKey",password_hash AS "passwordHash" FROM users WHERE email=$1', [normalizedEmail]);
  if (!rows.length || !(await verifyPassword(String(password || ''), rows[0].passwordHash))) return reply.code(401).send({ error: 'Email or password is incorrect.' });
  await createSession(rows[0].id, reply);
  return { user: publicUser(rows[0]) };
});

app.get('/api/auth/me', auth, async request => ({ user: request.user }));
app.get('/api/admin/overview', adminAuth, async () => {
  const { rows } = await pool.query(`SELECT
    (SELECT count(*)::int FROM users) AS "userCount",
    (SELECT count(*)::int FROM posts) AS "postCount",
    (SELECT count(*)::int FROM follows) AS "followCount",
    (SELECT count(*)::int FROM likes) AS "likeCount",
    (SELECT count(*)::int FROM comments) AS "commentCount",
    (SELECT count(*)::int FROM messages) AS "messageCount",
    (SELECT count(*)::int FROM stories WHERE expires_at>now()) AS "activeStoryCount",
    (SELECT count(*)::int FROM sessions WHERE expires_at>now()) AS "activeSessionCount"`);
  return { overview: rows[0] };
});
app.get('/api/admin/users', adminAuth, async request => {
  const query = String(request.query.q || '').trim().slice(0, 48);
  const limit = Math.min(Math.max(Number(request.query.limit) || 30, 1), 60);
  const offset = Math.max(Number(request.query.offset) || 0, 0);
  const [total, users] = await Promise.all([
    pool.query('SELECT count(*)::int AS total FROM users WHERE $1=\'\' OR username ILIKE \'%\'||$1||\'%\' OR display_name ILIKE \'%\'||$1||\'%\'', [query]),
    pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.created_at AS "createdAt",
      (SELECT count(*)::int FROM follows f WHERE f.followee_id=u.id) AS "followerCount",
      (SELECT count(*)::int FROM follows f WHERE f.follower_id=u.id) AS "followingCount",
      (SELECT count(*)::int FROM posts p WHERE p.user_id=u.id) AS "postCount",
      (SELECT count(*)::int FROM likes l JOIN posts p ON p.id=l.post_id WHERE p.user_id=u.id) AS "likesReceived",
      (SELECT count(*)::int FROM comments c JOIN posts p ON p.id=c.post_id WHERE p.user_id=u.id) AS "commentsReceived",
      (SELECT count(*)::int FROM likes l WHERE l.user_id=u.id) AS "likesGiven",
      (SELECT count(*)::int FROM comments c WHERE c.user_id=u.id) AS "commentsGiven",
      (SELECT count(*)::int FROM messages m WHERE m.sender_id=u.id) AS "messagesSent"
      FROM users u WHERE $1='' OR u.username ILIKE '%'||$1||'%' OR u.display_name ILIKE '%'||$1||'%'
      ORDER BY u.created_at DESC LIMIT $2 OFFSET $3`, [query, limit, offset]),
  ]);
  return { total: total.rows[0].total, users: users.rows };
});
app.get('/api/settings', auth, async request => {
  const { rows } = await pool.query('SELECT is_private AS "isPrivate" FROM users WHERE id=$1', [request.user.id]);
  return { settings: { isPrivate: Boolean(rows[0]?.isPrivate) } };
});
app.put('/api/settings', stateful, async (request, reply) => {
  if (typeof request.body?.isPrivate !== 'boolean') return reply.code(400).send({ error: 'Choose whether your account is private.' });
  const { rows } = await pool.query('UPDATE users SET is_private=$2 WHERE id=$1 RETURNING is_private AS "isPrivate"', [request.user.id, request.body.isPrivate]);
  return { settings: { isPrivate: rows[0].isPrivate } };
});
app.post('/api/auth/logout', stateful, async (request, reply) => {
  await pool.query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(request.cookies[cookieName])]);
  reply.clearCookie(cookieName, cookieOptions());
  return { ok: true };
});

app.post('/api/uploads/presign', stateful, async (request, reply) => {
  const { contentType, purpose, size } = request.body || {};
  if (!['avatar', 'post', 'story', 'message'].includes(purpose)) return reply.code(400).send({ error: 'Choose a valid upload purpose.' });
  return presignUpload(request.user.id, { contentType, purpose, size });
});
app.put('/api/uploads/local', { ...stateful, bodyLimit: 50_000_000 }, async (request, reply) => {
  if (useS3) return reply.code(404).send({ error: 'Local media uploads are disabled.' });
  const key = String(request.query.key || '');
  const contentType = String(request.query.contentType || '');
  assertOwnedMedia(request.user.id, key);
  const purpose = key.split('/')[2];
  if (!['avatar','post','story','message'].includes(purpose)) return reply.code(400).send({ error: 'Invalid upload purpose.' });
  const maxBytes = purpose === 'avatar' ? 8_000_000 : purpose === 'message' ? 15_000_000 : 50_000_000;
  if (!Buffer.isBuffer(request.body) || request.body.length < 1 || request.body.length > maxBytes) return reply.code(413).send({ error: `Choose a file under ${Math.round(maxBytes / 1_000_000)} MB.` });
  if (purpose === 'message' && !contentType.startsWith('image/') && contentType !== 'application/octet-stream') return reply.code(415).send({ error: 'Message attachments must be images.' });
  await saveLocalUpload(key, contentType, request.body);
  return reply.code(201).send({ ok: true });
});
app.get('/media/*', async (request, reply) => {
  const key = request.params['*'];
  if (key.split('/')[2] === 'message') return reply.code(404).send({ error: 'Media not found.' });
  const result = await readLocalMedia(key);
  reply.type(result.mime).header('Cache-Control', 'public, max-age=86400, immutable');
  return result.body;
});

app.get('/api/profiles/:username', auth, async (request, reply) => {
  const { rows } = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.bio,u.website,u.is_private AS "isPrivate",u.avatar_key AS "avatarKey",u.created_at AS "createdAt",
    (SELECT count(*)::int FROM follows f WHERE f.followee_id=u.id) AS "followerCount",
    (SELECT count(*)::int FROM follows f WHERE f.follower_id=u.id) AS "followingCount",
    EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followee_id=u.id) AS "isFollowing",
    EXISTS(SELECT 1 FROM follow_requests r WHERE r.requester_id=$2 AND r.recipient_id=u.id) AS "isRequested"
    FROM users u WHERE u.username=$1`, [request.params.username.toLowerCase(), request.user.id]);
  if (!rows.length) return reply.code(404).send({ error: 'Profile not found.' });
  const user = rows[0];
  const mayViewPosts = !user.isPrivate || user.isFollowing || user.id === request.user.id;
  const posts = mayViewPosts ? await pool.query(`${postSelect} WHERE p.user_id=$2 ORDER BY p.created_at DESC LIMIT 36`, [request.user.id, user.id]) : { rows: [] };
  return { profile: { ...publicUser(user), followerCount: user.followerCount, followingCount: user.followingCount, isFollowing: user.isFollowing, isRequested: user.isRequested, isMe: user.id === request.user.id }, posts: posts.rows.map(shapePost), postsHidden: !mayViewPosts };
});

app.get('/api/profiles/:username/connections', auth, async (request, reply) => {
  const type = request.query.type === 'following' ? 'following' : request.query.type === 'followers' ? 'followers' : null;
  if (!type) return reply.code(400).send({ error: 'Choose followers or following.' });
  const profile = await pool.query(`SELECT u.id,u.is_private AS "isPrivate",
    EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followee_id=u.id) AS "isFollowing"
    FROM users u WHERE u.username=$1`, [request.params.username.toLowerCase(), request.user.id]);
  if (!profile.rowCount) return reply.code(404).send({ error: 'Profile not found.' });
  const owner = profile.rows[0];
  if (owner.isPrivate && owner.id !== request.user.id && !owner.isFollowing) return reply.code(403).send({ error: 'Follow this private account to see its connections.' });
  const limit = Math.max(1, Math.min(50, Number.parseInt(request.query.limit, 10) || 50));
  const offset = Math.max(0, Math.min(10000, Number.parseInt(request.query.offset, 10) || 0));
  const relation = type === 'followers' ? 'f.followee_id=$1 AND u.id=f.follower_id' : 'f.follower_id=$1 AND u.id=f.followee_id';
  const { rows } = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.bio,u.website,u.is_private AS "isPrivate",u.avatar_key AS "avatarKey",
      EXISTS(SELECT 1 FROM follows mine WHERE mine.follower_id=$2 AND mine.followee_id=u.id) AS "isFollowing",
      EXISTS(SELECT 1 FROM follow_requests r WHERE r.requester_id=$2 AND r.recipient_id=u.id) AS "isRequested",
      count(*) OVER()::int AS total
    FROM follows f JOIN users u ON ${relation}
    ORDER BY u.username LIMIT $3 OFFSET $4`, [owner.id, request.user.id, limit, offset]);
  const total = rows[0]?.total || 0;
  return { type, total, users: rows.map(({ total: _total, ...row }) => ({ ...publicUser(row), isFollowing: row.isFollowing, isRequested: row.isRequested })) };
});

app.put('/api/profiles/me', stateful, async (request, reply) => {
  const { displayName, bio, website = '', avatarKey } = request.body || {};
  if (typeof displayName !== 'string' || displayName.trim().length < 1 || displayName.trim().length > 60) return reply.code(400).send({ error: 'Display name must be 1–60 characters.' });
  if (typeof bio !== 'string' || bio.length > 160) return reply.code(400).send({ error: 'Bio must be 160 characters or fewer.' });
  if (typeof website !== 'string' || website.length > 200) return reply.code(400).send({ error: 'Website must be 200 characters or fewer.' });
  let normalizedWebsite = '';
  if (website.trim()) {
    try {
      const parsed = new URL(website.trim());
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('unsupported protocol');
      normalizedWebsite = parsed.toString();
    } catch { return reply.code(400).send({ error: 'Enter a valid website URL beginning with https:// or http://.' }); }
  }
  if (avatarKey) assertOwnedMedia(request.user.id, avatarKey);
  if (avatarKey) await assertUploadedMedia(request.user.id, avatarKey, 'avatar', 8_000_000);
  const { rows } = await pool.query('UPDATE users SET display_name=$2,bio=$3,website=$4,avatar_key=COALESCE($5,avatar_key) WHERE id=$1 RETURNING id,email,username,display_name AS "displayName",bio,website,is_private AS "isPrivate",avatar_key AS "avatarKey"', [request.user.id, displayName.trim(), bio.trim(), normalizedWebsite, avatarKey || null]);
  return { user: publicUser(rows[0]) };
});

app.get('/api/search', auth, async request => {
  const q = String(request.query.q || '').trim().replace(/^@/, '').slice(0, 40);
  if (q.length < 2) return { users: [] };
  const { rows } = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.bio,u.is_private AS "isPrivate",u.avatar_key AS "avatarKey",
    EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followee_id=u.id) AS "isFollowing",
    EXISTS(SELECT 1 FROM follow_requests r WHERE r.requester_id=$2 AND r.recipient_id=u.id) AS "isRequested"
    FROM users u WHERE u.id<>$2 AND (u.username ILIKE $1 OR u.display_name ILIKE $1) ORDER BY u.username LIMIT 24`, [`%${q}%`, request.user.id]);
  return { users: rows.map(row => ({ ...publicUser(row), isFollowing: row.isFollowing, isRequested: row.isRequested })) };
});

app.get('/api/suggestions', auth, async request => {
  const { rows } = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.bio,u.is_private AS "isPrivate",u.avatar_key AS "avatarKey",
    EXISTS(SELECT 1 FROM follow_requests r WHERE r.requester_id=$1 AND r.recipient_id=u.id) AS "isRequested"
    FROM users u WHERE u.id<>$1 AND NOT EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followee_id=u.id)
    ORDER BY (SELECT count(*) FROM follows f WHERE f.followee_id=u.id) DESC,u.created_at DESC LIMIT 6`, [request.user.id]);
  return { users: rows.map(row => ({ ...publicUser(row), isRequested: row.isRequested })) };
});

app.post('/api/follows/:userId', stateful, async (request, reply) => {
  const targetId = request.params.userId;
  if (targetId === request.user.id) return reply.code(400).send({ error: 'You cannot follow yourself.' });
  const target = await pool.query('SELECT is_private AS "isPrivate" FROM users WHERE id=$1', [targetId]);
  if (!target.rowCount) return reply.code(404).send({ error: 'Account not found.' });
  const alreadyFollowing = await pool.query('SELECT 1 FROM follows WHERE follower_id=$1 AND followee_id=$2', [request.user.id, targetId]);
  if (alreadyFollowing.rowCount) return { following: true, requested: false };
  if (target.rows[0].isPrivate) {
    const requested = await pool.query('INSERT INTO follow_requests(requester_id,recipient_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING requester_id', [request.user.id, targetId]);
    if (requested.rowCount) {
      const result = await pool.query('INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1,$2,\'follow_request\') RETURNING id,kind,created_at AS "createdAt"', [targetId, request.user.id]);
      sendToUser(targetId, { type: 'notification.new', notification: result.rows[0] });
    }
    return { following: false, requested: true };
  }
  const inserted = await pool.query('INSERT INTO follows(follower_id,followee_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING followee_id', [request.user.id, targetId]);
  if (inserted.rowCount) {
    const result = await pool.query('INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1,$2,\'follow\') RETURNING id,kind,created_at AS "createdAt"', [targetId, request.user.id]);
    sendToUser(targetId, { type: 'notification.new', notification: result.rows[0] });
  }
  return { following: true, requested: false };
});

app.delete('/api/follows/:userId', stateful, async request => {
  await pool.query('DELETE FROM follows WHERE follower_id=$1 AND followee_id=$2', [request.user.id, request.params.userId]);
  await pool.query('DELETE FROM follow_requests WHERE requester_id=$1 AND recipient_id=$2', [request.user.id, request.params.userId]);
  return { following: false };
});

app.post('/api/follow-requests/:requesterId/accept', stateful, async (request, reply) => {
  const requesterId = request.params.requesterId;
  const client = await pool.connect();
  let notification;
  try {
    await client.query('BEGIN');
    const removed = await client.query('DELETE FROM follow_requests WHERE requester_id=$1 AND recipient_id=$2 RETURNING requester_id', [requesterId, request.user.id]);
    if (!removed.rowCount) { await client.query('ROLLBACK'); return reply.code(404).send({ error: 'Follow request not found.' }); }
    await client.query('DELETE FROM notifications WHERE recipient_id=$1 AND actor_id=$2 AND kind=\'follow_request\'', [request.user.id, requesterId]);
    await client.query('INSERT INTO follows(follower_id,followee_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [requesterId, request.user.id]);
    const inserted = await client.query('INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1,$2,\'follow\') RETURNING id,kind,created_at AS "createdAt"', [requesterId, request.user.id]);
    notification = inserted.rows[0];
    await client.query('COMMIT');
    sendToUser(requesterId, { type: 'notification.new', notification });
    return { accepted: true };
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
});
app.delete('/api/follow-requests/:requesterId', stateful, async request => {
  await pool.query('DELETE FROM follow_requests WHERE requester_id=$1 AND recipient_id=$2', [request.params.requesterId, request.user.id]);
  await pool.query('DELETE FROM notifications WHERE recipient_id=$1 AND actor_id=$2 AND kind=\'follow_request\'', [request.user.id, request.params.requesterId]);
  return { removed: true };
});

app.get('/api/feed', auth, async request => {
  const limit = Math.min(Math.max(Number(request.query.limit) || 20, 1), 40);
  const before = request.query.before ? new Date(request.query.before) : null;
  const { rows } = await pool.query(`${postSelect} WHERE (p.user_id=$2 OR p.user_id IN (SELECT followee_id FROM follows WHERE follower_id=$2) OR p.user_id IN (SELECT id FROM users WHERE username='jengram_moments')) AND ($3::timestamptz IS NULL OR p.created_at<$3) ORDER BY p.created_at DESC LIMIT $4`, [request.user.id, request.user.id, before, limit]);
  return { posts: rows.map(shapePost), next: rows.length === limit ? rows.at(-1).createdAt : null };
});

app.get('/api/explore', auth, async request => {
  const limit = Math.min(Math.max(Number(request.query.limit) || 24, 1), 40);
  const before = request.query.before ? new Date(request.query.before) : null;
  const { rows } = await pool.query(`${postSelect} WHERE (NOT u.is_private OR u.id=$1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followee_id=u.id)) AND ($2::timestamptz IS NULL OR p.created_at<$2) ORDER BY (SELECT count(*) FROM likes l WHERE l.post_id=p.id) DESC,p.created_at DESC LIMIT $3`, [request.user.id, before, limit]);
  return { posts: rows.map(shapePost), next: rows.length === limit ? rows.at(-1).createdAt : null };
});
app.get('/api/posts/:postId', auth, async (request, reply) => {
  const access = await pool.query(`SELECT p.user_id AS "userId",u.is_private AS "isPrivate" FROM posts p JOIN users u ON u.id=p.user_id WHERE p.id=$1`, [request.params.postId]);
  if (!access.rowCount) return reply.code(404).send({ error: 'Post not found.' });
  const ownerId = access.rows[0].userId;
  if (access.rows[0].isPrivate && ownerId !== request.user.id && !(await pool.query('SELECT 1 FROM follows WHERE follower_id=$1 AND followee_id=$2', [request.user.id, ownerId])).rowCount) return reply.code(404).send({ error: 'Post not found.' });
  const { rows } = await pool.query(`${postSelect} WHERE p.id=$2`, [request.user.id, request.params.postId]);
  return { post: shapePost(rows[0]) };
});
app.get('/api/saved', auth, async request => {
  const { rows } = await pool.query(`${postSelect} JOIN saved_posts saved ON saved.post_id=p.id AND saved.user_id=$1 WHERE (NOT u.is_private OR u.id=$1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followee_id=u.id)) ORDER BY saved.created_at DESC LIMIT 80`, [request.user.id]);
  return { posts: rows.map(shapePost) };
});

app.post('/api/posts', stateful, async (request, reply) => {
  const { mediaKey, mediaType, caption = '' } = request.body || {};
  assertOwnedMedia(request.user.id, mediaKey);
  if (!['image', 'video'].includes(mediaType) || typeof caption !== 'string' || caption.length > 2200) return reply.code(400).send({ error: 'Check the post type and caption length.' });
  const uploadedMedia = await assertUploadedMedia(request.user.id, mediaKey, 'post', 50_000_000);
  if ((mediaType === 'video') !== uploadedMedia.ContentType.startsWith('video/')) return reply.code(400).send({ error: 'Post type must match the uploaded file.' });
  const { rows } = await pool.query('INSERT INTO posts(user_id,media_key,media_type,caption) VALUES($1,$2,$3,$4) RETURNING id', [request.user.id, mediaKey, mediaType, caption.trim()]);
  const post = await pool.query(`${postSelect} WHERE p.id=$2`, [request.user.id, rows[0].id]);
  return reply.code(201).send({ post: shapePost(post.rows[0]) });
});

app.post('/api/posts/:postId/save', stateful, async (request, reply) => {
  const post = await pool.query('SELECT p.user_id,u.is_private AS "isPrivate" FROM posts p JOIN users u ON u.id=p.user_id WHERE p.id=$1', [request.params.postId]);
  if (!post.rowCount) return reply.code(404).send({ error: 'Post not found.' });
  if (post.rows[0].isPrivate && post.rows[0].user_id !== request.user.id && !(await pool.query('SELECT 1 FROM follows WHERE follower_id=$1 AND followee_id=$2', [request.user.id, post.rows[0].user_id])).rowCount) return reply.code(404).send({ error: 'Post not found.' });
  await pool.query('INSERT INTO saved_posts(user_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [request.user.id, request.params.postId]);
  return { saved: true };
});
app.delete('/api/posts/:postId/save', stateful, async request => {
  await pool.query('DELETE FROM saved_posts WHERE user_id=$1 AND post_id=$2', [request.user.id, request.params.postId]);
  return { saved: false };
});

app.delete('/api/posts/:postId', stateful, async (request, reply) => {
  const { rowCount } = await pool.query('DELETE FROM posts WHERE id=$1 AND user_id=$2', [request.params.postId, request.user.id]);
  if (!rowCount) return reply.code(404).send({ error: 'Post not found or you do not own it.' });
  return { ok: true };
});

app.post('/api/posts/:postId/like', stateful, async (request, reply) => {
  const client = await pool.connect();
  let notification;
  try {
    await client.query('BEGIN');
    const post = await client.query('SELECT user_id FROM posts WHERE id=$1', [request.params.postId]);
    if (!post.rowCount) { await client.query('ROLLBACK'); return reply.code(404).send({ error: 'Post not found.' }); }
    const existing = await client.query('DELETE FROM likes WHERE user_id=$1 AND post_id=$2 RETURNING post_id', [request.user.id, request.params.postId]);
    const liked = !existing.rowCount;
    if (liked) {
      await client.query('INSERT INTO likes(user_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING', [request.user.id, request.params.postId]);
      if (post.rows[0].user_id !== request.user.id) {
        const result = await client.query('INSERT INTO notifications(recipient_id,actor_id,kind,post_id) VALUES($1,$2,\'like\',$3) RETURNING id,kind,created_at AS "createdAt",post_id AS "postId"', [post.rows[0].user_id, request.user.id, request.params.postId]);
        notification = result.rows[0];
      }
    }
    await client.query('COMMIT');
    if (notification) sendToUser(post.rows[0].user_id, { type: 'notification.new', notification });
    const count = await pool.query('SELECT count(*)::int AS count FROM likes WHERE post_id=$1', [request.params.postId]);
    return { liked, likeCount: count.rows[0].count };
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
});

app.get('/api/posts/:postId/comments', auth, async (request, reply) => {
  const { rows } = await pool.query(`SELECT c.id,c.body,c.created_at AS "createdAt",u.id AS "userId",u.username,u.display_name AS "displayName",u.avatar_key AS "avatarKey" FROM comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=$1 ORDER BY c.created_at LIMIT 100`, [request.params.postId]);
  const post = await pool.query('SELECT 1 FROM posts WHERE id=$1', [request.params.postId]);
  if (!post.rowCount) return reply.code(404).send({ error: 'Post not found.' });
  return { comments: rows.map(row => ({ id: row.id, body: row.body, createdAt: row.createdAt, author: publicUser({ ...row, id: row.userId }) })) };
});

app.post('/api/posts/:postId/comments', stateful, async (request, reply) => {
  const body = typeof request.body?.body === 'string' ? request.body.body.trim() : '';
  if (!body || body.length > 1000) return reply.code(400).send({ error: 'A comment must be 1–1000 characters.' });
  const client = await pool.connect();
  let notification;
  try {
    await client.query('BEGIN');
    const post = await client.query('SELECT user_id FROM posts WHERE id=$1', [request.params.postId]);
    if (!post.rowCount) { await client.query('ROLLBACK'); return reply.code(404).send({ error: 'Post not found.' }); }
    const { rows } = await client.query('INSERT INTO comments(user_id,post_id,body) VALUES($1,$2,$3) RETURNING id,body,created_at AS "createdAt"', [request.user.id, request.params.postId, body]);
    if (post.rows[0].user_id !== request.user.id) {
      const result = await client.query('INSERT INTO notifications(recipient_id,actor_id,kind,post_id) VALUES($1,$2,\'comment\',$3) RETURNING id,kind,created_at AS "createdAt",post_id AS "postId"', [post.rows[0].user_id, request.user.id, request.params.postId]);
      notification = result.rows[0];
    }
    await client.query('COMMIT');
    if (notification) sendToUser(post.rows[0].user_id, { type: 'notification.new', notification });
    return reply.code(201).send({ comment: { ...rows[0], author: request.user } });
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
});

app.get('/api/stories', auth, async request => {
  const { rows } = await pool.query(`SELECT s.id,s.media_key AS "mediaKey",s.created_at AS "createdAt",s.expires_at AS "expiresAt",u.username,u.display_name AS "displayName",u.avatar_key AS "avatarKey" FROM stories s JOIN users u ON u.id=s.user_id WHERE s.expires_at>now() AND (s.user_id=$1 OR s.user_id IN (SELECT followee_id FROM follows WHERE follower_id=$1)) ORDER BY s.created_at`, [request.user.id]);
  const groups = new Map();
  for (const row of rows) { const item = groups.get(row.username) || { username: row.username, displayName: row.displayName, avatarUrl: row.avatarKey ? mediaUrl(row.avatarKey) : null, stories: [] }; item.stories.push({ id: row.id, mediaUrl: mediaUrl(row.mediaKey), createdAt: row.createdAt, expiresAt: row.expiresAt }); groups.set(row.username, item); }
  return { stories: [...groups.values()] };
});

app.post('/api/stories', stateful, async (request, reply) => {
  const { mediaKey } = request.body || {};
  assertOwnedMedia(request.user.id, mediaKey);
  await assertUploadedMedia(request.user.id, mediaKey, 'story', 50_000_000);
  const { rows } = await pool.query('INSERT INTO stories(user_id,media_key) VALUES($1,$2) RETURNING id,created_at AS "createdAt",expires_at AS "expiresAt"', [request.user.id, mediaKey]);
  return reply.code(201).send({ story: { ...rows[0], mediaUrl: mediaUrl(mediaKey) } });
});

app.get('/api/notifications', auth, async request => {
  const { rows } = await pool.query(`SELECT n.id AS "notificationId",n.kind,n.read_at AS "readAt",n.created_at AS "createdAt",n.post_id AS "postId",u.id AS "actorId",u.username,u.display_name AS "displayName",u.bio,u.is_private AS "isPrivate",u.avatar_key AS "avatarKey" FROM notifications n LEFT JOIN users u ON u.id=n.actor_id WHERE n.recipient_id=$1 ORDER BY n.created_at DESC LIMIT 60`, [request.user.id]);
  return { notifications: rows.map(({ notificationId, actorId, ...row }) => ({ ...row, id: notificationId, actor: row.username ? publicUser({ ...row, id: actorId }) : null, avatarKey: undefined })), unreadCount: rows.filter(row => !row.readAt).length };
});
app.post('/api/notifications/read', stateful, async request => {
  await pool.query('UPDATE notifications SET read_at=now() WHERE recipient_id=$1 AND read_at IS NULL', [request.user.id]);
  return { ok: true };
});

app.get('/api/conversations', auth, async request => {
  const { rows } = await pool.query(`SELECT c.id,c.created_at AS "createdAt",peer.id AS "peerId",peer.username,peer.display_name AS "displayName",peer.avatar_key AS "avatarKey",
    last.body AS "lastMessage",last.encrypted_body AS "encryptedBody",last.created_at AS "lastMessageAt",last.media_key AS "lastMediaKey",
    (SELECT count(*)::int FROM messages unread WHERE unread.conversation_id=c.id AND unread.sender_id<>$1 AND unread.created_at>mine.last_read_at) AS "unreadCount"
    FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=$1
    JOIN conversation_members other ON other.conversation_id=c.id AND other.user_id<>$1
    JOIN users peer ON peer.id=other.user_id
    LEFT JOIN LATERAL (SELECT body,encrypted_body,created_at,media_key FROM messages WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1) last ON true
    ORDER BY COALESCE(last.created_at,c.created_at) DESC`, [request.user.id]);
  return { conversations: rows.map(row => ({ id: row.id, createdAt: row.createdAt, peer: publicUser({ ...row, id: row.peerId }), lastMessage: row.encryptedBody ? '🔒 Encrypted message' : row.lastMessage, lastMessageAt: row.lastMessageAt, hasMedia: Boolean(row.lastMediaKey), unreadCount: row.unreadCount })) };
});

app.get('/api/conversations/unread-count', auth, async request => {
  const { rows } = await pool.query(`SELECT count(*)::int AS count FROM messages m
    JOIN conversation_members cm ON cm.conversation_id=m.conversation_id AND cm.user_id=$1
    WHERE m.sender_id<>$1 AND m.created_at>cm.last_read_at`, [request.user.id]);
  return { count: rows[0]?.count || 0 };
});

app.post('/api/conversations', stateful, async (request, reply) => {
  const username = String(request.body?.username || '').toLowerCase();
  const peer = await pool.query('SELECT id,username FROM users WHERE username=$1', [username]);
  if (!peer.rowCount || peer.rows[0].id === request.user.id) return reply.code(404).send({ error: 'Choose another existing Jengram member.' });
  const pair = [request.user.id, peer.rows[0].id].sort();
  const directKey = pair.join(':');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [directKey]);
    let conversation = await client.query('SELECT id FROM conversations WHERE direct_key=$1', [directKey]);
    if (!conversation.rowCount) {
      conversation = await client.query('INSERT INTO conversations(direct_key) VALUES($1) RETURNING id', [directKey]);
      await client.query('INSERT INTO conversation_members(conversation_id,user_id) VALUES($1,$2),($1,$3)', [conversation.rows[0].id, pair[0], pair[1]]);
    }
    await client.query('COMMIT');
    return reply.code(200).send({ conversation: { id: conversation.rows[0].id, peer: { id: peer.rows[0].id, username: peer.rows[0].username } } });
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
});

async function assertConversationMember(userId, conversationId) {
  const result = await pool.query('SELECT 1 FROM conversation_members WHERE user_id=$1 AND conversation_id=$2', [userId, conversationId]);
  return Boolean(result.rowCount);
}
async function validateMessageEnvelope(userId, conversationId, encryptedBody) {
  if (!encryptedBody || typeof encryptedBody !== 'object' || ![1, 2].includes(encryptedBody.version) || !encryptedBody.recipients || typeof encryptedBody.recipients !== 'object' || JSON.stringify(encryptedBody).length > 50_000) return 'Messages must use a supported encrypted format.';
  if (encryptedBody.version === 1) {
    const members = await pool.query('SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id=$1', [conversationId]);
    if (Object.keys(encryptedBody.recipients).length !== members.rowCount || members.rows.some(member => !encryptedBody.recipients[member.userId])) return 'The encrypted message must include every conversation member.';
    return null;
  }
  const senderDeviceId = encryptedBody.senderDeviceId;
  if (typeof senderDeviceId !== 'string' || !(await pool.query('SELECT 1 FROM message_keys WHERE user_id=$1 AND device_id=$2', [userId, senderDeviceId])).rowCount) return 'This device messaging key is not registered. Refresh the app and try again.';
  const [members, devices] = await Promise.all([
    pool.query('SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id=$1', [conversationId]),
    pool.query(`SELECT cm.user_id AS "userId",k.device_id AS "deviceId" FROM conversation_members cm LEFT JOIN message_keys k ON k.user_id=cm.user_id WHERE cm.conversation_id=$1`, [conversationId]),
  ]);
  if (devices.rows.some(device => !device.deviceId)) return 'Each conversation member needs to sign in once to enable secure messaging.';
  const expected = devices.rows.map(device => `${device.userId}:${device.deviceId}`);
  if (Object.keys(encryptedBody.recipients).length !== expected.length || expected.some(deviceId => !encryptedBody.recipients[deviceId])) return 'The encrypted message must include every conversation device.';
  if (!members.rows.some(member => member.userId === userId)) return 'Conversation not found.';
  return null;
}
app.post('/api/conversations/:conversationId/read', stateful, async (request, reply) => {
  const result = await pool.query('UPDATE conversation_members SET last_read_at=clock_timestamp() WHERE conversation_id=$1 AND user_id=$2 RETURNING conversation_id', [request.params.conversationId, request.user.id]);
  if (!result.rowCount) return reply.code(404).send({ error: 'Conversation not found.' });
  return { ok: true };
});
app.put('/api/messages/keys', stateful, async (request, reply) => {
  const key = request.body?.publicKey;
  const deviceId = request.body?.deviceId || 'legacy';
  const fingerprint = request.body?.fingerprint;
  if (!['legacy', 'recovery'].includes(deviceId) && (typeof deviceId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(deviceId)) || key?.kty !== 'EC' || key?.crv !== 'P-256' || typeof key.x !== 'string' || typeof key.y !== 'string' || typeof fingerprint !== 'string' || !/^(?:[a-f0-9]{4} ?){15}[a-f0-9]{4}$/i.test(fingerprint)) return reply.code(400).send({ error: 'Invalid messaging public key.' });
  const result = await pool.query(`INSERT INTO message_keys(user_id,device_id,public_key,fingerprint) VALUES($1,$2,$3,$4)
    ON CONFLICT(user_id,device_id) DO UPDATE SET updated_at=now() WHERE message_keys.fingerprint=EXCLUDED.fingerprint
    RETURNING fingerprint`, [request.user.id, deviceId, key, fingerprint]);
  if (!result.rowCount) return reply.code(409).send({ error: 'This device ID is already registered to a different messaging key. Remove this browser’s local Jengram messaging data only if you understand that older messages on this device may become unreadable.' });
  return { fingerprint: result.rows[0].fingerprint };
});
app.get('/api/messages/key-backup', auth, async request => {
  const { rows } = await pool.query('SELECT encrypted_backup AS backup FROM message_key_backups WHERE user_id=$1', [request.user.id]);
  return { backup: rows[0]?.backup || null };
});
app.put('/api/messages/key-backup', stateful, async (request, reply) => {
  const backup = request.body?.backup;
  if (!backup || backup.version !== 1 || backup.kdf !== 'PBKDF2-SHA-256' || backup.deviceId !== 'recovery' || !backup.publicKey || typeof backup.salt !== 'string' || typeof backup.iv !== 'string' || typeof backup.ciphertext !== 'string' || backup.ciphertext.length > 16000 || backup.iterations !== 600000) return reply.code(400).send({ error: 'Invalid encrypted messaging backup.' });
  await pool.query(`INSERT INTO message_key_backups(user_id,encrypted_backup) VALUES($1,$2)
    ON CONFLICT(user_id) DO UPDATE SET encrypted_backup=EXCLUDED.encrypted_backup,updated_at=now()`, [request.user.id, backup]);
  return { saved: true };
});
app.get('/api/conversations/:conversationId/keys', auth, async (request, reply) => {
  if (!(await assertConversationMember(request.user.id, request.params.conversationId))) return reply.code(404).send({ error: 'Conversation not found.' });
  const { rows } = await pool.query(`SELECT cm.user_id AS "userId",k.device_id AS "deviceId",k.public_key AS "publicKey",k.fingerprint
    FROM conversation_members cm LEFT JOIN message_keys k ON k.user_id=cm.user_id WHERE cm.conversation_id=$1 ORDER BY cm.user_id,k.created_at`, [request.params.conversationId]);
  return { keys: rows };
});
app.get('/api/conversations/:conversationId/messages', auth, async (request, reply) => {
  if (!(await assertConversationMember(request.user.id, request.params.conversationId))) return reply.code(404).send({ error: 'Conversation not found.' });
  const before = request.query.before ? new Date(request.query.before) : null;
  const { rows } = await pool.query(`SELECT m.id,m.conversation_id AS "conversationId",m.body,m.encrypted_body AS "encryptedBody",m.sender_device_id AS "senderDeviceId",m.media_key AS "mediaKey",m.created_at AS "createdAt",u.id AS "userId",u.username FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=$1 AND ($2::timestamptz IS NULL OR m.created_at<$2) ORDER BY m.created_at DESC LIMIT 60`, [request.params.conversationId, before]);
  const ordered = rows.reverse();
  const envelopes = ordered.length ? await pool.query('SELECT message_id AS "messageId",device_id AS "deviceId",envelope FROM message_device_envelopes WHERE user_id=$1 AND message_id=ANY($2::uuid[])', [request.user.id, ordered.map(row => row.id)]) : { rows: [] };
  const byMessage = new Map();
  for (const envelope of envelopes.rows) { const entries = byMessage.get(envelope.messageId) || {}; entries[envelope.deviceId] = envelope.envelope; byMessage.set(envelope.messageId, entries); }
  const shaped = await Promise.all(ordered.map(async row => ({ ...row, senderId: row.userId, deviceEnvelopes: byMessage.get(row.id) || {}, mediaUrl: row.mediaKey ? await privateMediaUrl(row.mediaKey) : null, isMine: row.userId === request.user.id })));
  return { messages: shaped };
});
app.put('/api/conversations/:conversationId/messages/:messageId/device-envelope', stateful, async (request, reply) => {
  const deviceId = request.body?.deviceId;
  const envelope = request.body?.envelope;
  if (deviceId !== 'recovery' || !envelope || typeof envelope !== 'object' || JSON.stringify(envelope).length > 12000) return reply.code(400).send({ error: 'Invalid recovery envelope.' });
  if (!(await assertConversationMember(request.user.id, request.params.conversationId))) return reply.code(404).send({ error: 'Message not found.' });
  const [message, device] = await Promise.all([
    pool.query('SELECT 1 FROM messages WHERE id=$1 AND conversation_id=$2', [request.params.messageId, request.params.conversationId]),
    pool.query('SELECT 1 FROM message_keys WHERE user_id=$1 AND device_id=$2', [request.user.id, deviceId]),
  ]);
  if (!message.rowCount || !device.rowCount) return reply.code(404).send({ error: 'Message or recovery key not found.' });
  await pool.query(`INSERT INTO message_device_envelopes(message_id,user_id,device_id,envelope) VALUES($1,$2,$3,$4)
    ON CONFLICT(message_id,user_id,device_id) DO UPDATE SET envelope=EXCLUDED.envelope`, [request.params.messageId, request.user.id, deviceId, envelope]);
  return { saved: true };
});
app.put('/api/conversations/:conversationId/recovery-envelopes', stateful, async (request, reply) => {
  const envelopes = request.body?.envelopes;
  if (!Array.isArray(envelopes) || !envelopes.length || envelopes.length > 60 || envelopes.some(item => !item || typeof item.messageId !== 'string' || item.envelope?.version !== 2 || item.envelope?.ephemeralPublicKey?.kty !== 'EC' || typeof item.envelope?.ciphertext !== 'string')) return reply.code(400).send({ error: 'Invalid messaging recovery envelopes.' });
  if (!(await assertConversationMember(request.user.id, request.params.conversationId))) return reply.code(404).send({ error: 'Conversation not found.' });
  if (!(await pool.query('SELECT 1 FROM message_keys WHERE user_id=$1 AND device_id=\'recovery\'', [request.user.id])).rowCount) return reply.code(404).send({ error: 'Messaging recovery key not found.' });
  const ids = envelopes.map(item => item.messageId);
  if (new Set(ids).size !== ids.length) return reply.code(400).send({ error: 'Duplicate message IDs are not allowed.' });
  const found = await pool.query('SELECT id FROM messages WHERE conversation_id=$1 AND id=ANY($2::uuid[])', [request.params.conversationId, ids]);
  if (found.rowCount !== ids.length) return reply.code(404).send({ error: 'One or more messages were not found.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const item of envelopes) await client.query(`INSERT INTO message_device_envelopes(message_id,user_id,device_id,envelope) VALUES($1,$2,'recovery',$3)
      ON CONFLICT(message_id,user_id,device_id) DO UPDATE SET envelope=EXCLUDED.envelope`, [item.messageId, request.user.id, item.envelope]);
    await client.query('COMMIT');
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  return { saved: envelopes.length };
});
app.post('/api/conversations/:conversationId/messages', stateful, async (request, reply) => {
  const conversationId = request.params.conversationId;
  if (!(await assertConversationMember(request.user.id, conversationId))) return reply.code(404).send({ error: 'Conversation not found.' });
  const encryptedBody = request.body?.encryptedBody;
  const mediaKey = typeof request.body?.mediaKey === 'string' ? request.body.mediaKey : null;
  const envelopeError = await validateMessageEnvelope(request.user.id, conversationId, encryptedBody);
  if (envelopeError) return reply.code(400).send({ error: envelopeError });
  const { rows: members } = await pool.query('SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id=$1', [conversationId]);
  const senderDeviceId = encryptedBody.version === 2 ? encryptedBody.senderDeviceId : 'legacy';
  if (mediaKey) await assertUploadedMedia(request.user.id, mediaKey, 'message', 15_000_000);
  const saved = await pool.query('INSERT INTO messages(conversation_id,sender_id,sender_device_id,body,media_key,encrypted_body) VALUES($1,$2,$3,\'\',$4,$5) RETURNING id,body,encrypted_body AS "encryptedBody",sender_device_id AS "senderDeviceId",media_key AS "mediaKey",created_at AS "createdAt"', [conversationId, request.user.id, senderDeviceId, mediaKey, encryptedBody]);
  const message = { ...saved.rows[0], conversationId, mediaUrl: mediaKey ? await privateMediaUrl(mediaKey) : null, senderId: request.user.id };
  for (const member of members) {
    sendToUser(member.userId, { type: 'message.new', conversationId, message });
    if (member.userId !== request.user.id) {
      const notification = await pool.query('INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1,$2,\'message\') RETURNING id,kind,created_at AS "createdAt"', [member.userId, request.user.id]);
      sendToUser(member.userId, { type: 'notification.new', notification: notification.rows[0] });
    }
  }
  return reply.code(201).send({ message });
});
app.get('/api/messages/media', auth, async (request, reply) => {
  const key = String(request.query.key || '');
  if (!key.startsWith('users/') || key.split('/')[2] !== 'message') return reply.code(404).send({ error: 'Media not found.' });
  const membership = await pool.query(`SELECT 1 FROM messages m JOIN conversation_members cm ON cm.conversation_id=m.conversation_id WHERE cm.user_id=$1 AND m.media_key=$2 LIMIT 1`, [request.user.id, key]);
  if (!membership.rowCount) return reply.code(404).send({ error: 'Media not found.' });
  if (useS3) return reply.redirect(await privateMediaUrl(key));
  const result = await readLocalMedia(key);
  reply.type(result.mime).header('Cache-Control', 'private, max-age=60');
  return result.body;
});

function sendToUser(userId, data) {
  for (const socket of socketsByUser.get(userId) || []) if (socket.readyState === 1) socket.send(JSON.stringify(data));
}
if (realtimeSockets) app.get('/api/realtime', { websocket: true }, async (socket, request) => {
  const token = request.cookies?.[cookieName];
  if (!token || (request.headers.origin && !webOrigins.has(request.headers.origin))) return socket.close(1008, 'Unauthorized');
  const { rows } = await pool.query('SELECT user_id AS "userId" FROM sessions WHERE token_hash=$1 AND expires_at>now()', [hashToken(token)]);
  if (!rows.length) return socket.close(1008, 'Session expired');
  const userId = rows[0].userId;
  const set = socketsByUser.get(userId) || new Set(); set.add(socket); socketsByUser.set(userId, set);
  socket.on('close', () => { set.delete(socket); if (!set.size) socketsByUser.delete(userId); });
  socket.on('message', async raw => {
    try {
      const message = JSON.parse(raw.toString());
      if (message.type !== 'message.send' || typeof message.conversationId !== 'string') return;
      if (!(await assertConversationMember(userId, message.conversationId))) return socket.send(JSON.stringify({ type: 'error', error: 'Conversation not found.' }));
      const encryptedBody = message.encryptedBody;
      const mediaKey = typeof message.mediaKey === 'string' ? message.mediaKey : null;
      const envelopeError = await validateMessageEnvelope(userId, message.conversationId, encryptedBody);
      if (envelopeError) return socket.send(JSON.stringify({ type: 'error', error: envelopeError }));
      const { rows: members } = await pool.query('SELECT user_id AS "userId" FROM conversation_members WHERE conversation_id=$1', [message.conversationId]);
      const senderDeviceId = encryptedBody.version === 2 ? encryptedBody.senderDeviceId : 'legacy';
      if (mediaKey) await assertUploadedMedia(userId, mediaKey, 'message', 15_000_000);
      if (!mediaKey && !JSON.stringify(encryptedBody).length) return;
      const saved = await pool.query('INSERT INTO messages(conversation_id,sender_id,sender_device_id,body,media_key,encrypted_body) VALUES($1,$2,$3,\'\',$4,$5) RETURNING id,body,encrypted_body AS "encryptedBody",sender_device_id AS "senderDeviceId",media_key AS "mediaKey",created_at AS "createdAt"', [message.conversationId, userId, senderDeviceId, mediaKey, encryptedBody]);
      const event = { type: 'message.new', conversationId: message.conversationId, message: { ...saved.rows[0], conversationId: message.conversationId, mediaUrl: mediaKey ? await privateMediaUrl(mediaKey) : null, senderId: userId } };
      for (const member of members.rows) {
        sendToUser(member.userId, event);
        if (member.userId !== userId) {
          const notification = await pool.query('INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1,$2,\'message\') RETURNING id,kind,created_at AS "createdAt"', [member.userId, userId]);
          sendToUser(member.userId, { type: 'notification.new', notification: notification.rows[0] });
        }
      }
    } catch (error) { app.log.error(error); if (socket.readyState === 1) socket.send(JSON.stringify({ type: 'error', error: 'Message could not be sent.' })); }
  });
});

app.addHook('onClose', async () => { for (const sockets of socketsByUser.values()) for (const socket of sockets) socket.close(1001, 'Server shutting down'); await pool.end(); });
const here = dirname(fileURLToPath(import.meta.url));
async function seedCuratedFeed() {
  const demoId = '00000000-0000-4000-8000-000000000001';
  const result = await pool.query(`INSERT INTO users(id,email,username,display_name,bio,password_hash)
    VALUES($1,'moments@jengram.local','jengram_moments','Jengram moments','A handful of little things worth noticing. Featured photography from Pexels; reel from MDN CC0.','disabled$seeded-account')
    ON CONFLICT DO NOTHING RETURNING id`, [demoId]);
  const account = result.rowCount ? result.rows[0] : (await pool.query('SELECT id FROM users WHERE id=$1 AND username=$2', [demoId, 'jengram_moments'])).rows[0];
  if (!account) { app.log.warn('Curated feed skipped because @jengram_moments is already reserved.'); return; }
  const samples = [
    ['alpine-dawn.jpg','image','Some mornings remind you that the world is still full of new beginnings. Photo: Simon Berger / Pexels.','image/jpeg'],
    ['golden-hour.jpg','image','Take the long way home when the sky looks like this. Photo: Eric Goverde / Pexels.','image/jpeg'],
    ['wildflower-reel.mp4','video','A tiny pause for your feed 🌼 Reel: MDN CC0 flower sample.','video/mp4'],
    ['mountain-lake.jpg','image','“The quiet moments are part of the story, too.” Photo: Quang Nguyen Vinh / Pexels.','image/jpeg'],
    ['morning-trail.jpg','image','A little fresh air, a slower pace, and nowhere else to be. Photo: Ferhan / Pexels.','image/jpeg'],
    ['snowy-mountain-reel.mp4','video','A slower route through the mountains. Reel: Pexels community video.','video/mp4','snowy-mountain-cover.jpg'],
    ['waterfall-reel.mp4','video','Let the noise of the water fill the quiet. Reel: Pexels community video.','video/mp4','waterfall-cover.jpg'],
    ['alpine-drive-reel.mp4','video','A road that makes you forget to check the time. Reel: Pexels community video.','video/mp4','alpine-drive-cover.jpg'],
  ];
  for (const [file, type, caption, mime, poster] of samples) {
    const mediaKey = `demo/jengram_moments/${file}`;
    const bytes = await readFile(new URL(`../demo-media/${file}`, import.meta.url));
    await ensureCuratedMedia(mediaKey, mime, bytes);
    const posterKey = poster ? `demo/jengram_moments/${poster}` : null;
    if (poster) await ensureCuratedMedia(posterKey, 'image/jpeg', await readFile(new URL(`../demo-media/${poster}`, import.meta.url)));
    await pool.query('INSERT INTO posts(user_id,media_key,media_type,caption,poster_key) SELECT $1,$2,$3,$4,$5 WHERE NOT EXISTS (SELECT 1 FROM posts WHERE user_id=$1 AND media_key=$2)', [account.id, mediaKey, type, caption, posterKey]);
  }
}
await pool.query(await readFile(new URL('../sql/schema.sql', import.meta.url), 'utf8'));
if (adminEmails.size) await pool.query('UPDATE users SET is_admin=TRUE WHERE lower(email)=ANY($1::text[])', [[...adminEmails]]);
await seedCuratedFeed();
if (!onVercel) await app.listen({ port: Number(process.env.PORT || 4000), host: '0.0.0.0' });

export default app;
