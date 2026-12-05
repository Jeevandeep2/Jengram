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
import { assertOwnedMedia, assertUploadedMedia, presignUpload, privateMediaUrl, mediaUrl, readLocalMedia, saveLocalUpload, ensureCuratedMedia, useS3 } from './storage.js';

const { Pool } = pg;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 15, idleTimeoutMillis: 30000 });
const app = Fastify({ logger: true, bodyLimit: 1024 * 1024, trustProxy: process.env.TRUST_PROXY === 'true' });
const socketsByUser = new Map();
const webOrigins = new Set((process.env.WEB_ORIGIN || 'http://localhost:5173').split(',').map(origin => origin.trim()).filter(Boolean));

await app.register(cookie);
await app.register(cors, { origin: (origin, callback) => callback(null, !origin || webOrigins.has(origin)), credentials: true });
await app.register(rateLimit, { max: Number(process.env.API_RATE_LIMIT_MAX || 240), timeWindow: '1 minute' });
app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
await app.register(websocket, { options: { maxPayload: 65536 } });
app.decorate('db', pool);
app.setErrorHandler((error, request, reply) => {
  request.log.error(error);
  const code = error.statusCode && error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 500;
  reply.code(code).send({ error: code === 500 ? 'Something went wrong. Please try again.' : error.message });
});

const auth = { preHandler: [authenticate] };
const stateful = { preHandler: [requireSameOrigin, authenticate] };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const usernamePattern = /^[a-z0-9_]{3,24}$/;
const publicUser = row => row && ({ id: row.id, username: row.username, displayName: row.displayName, bio: row.bio, avatarUrl: row.avatarKey ? mediaUrl(row.avatarKey) : null });

async function createSession(userId, reply) {
  const token = createSessionToken();
  await pool.query('INSERT INTO sessions(token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [hashToken(token), userId, sessionExpiry()]);
  reply.setCookie(cookieName, token, cookieOptions());
}

const postSelect = `SELECT p.id, p.user_id AS "userId", p.media_key AS "mediaKey", p.poster_key AS "posterKey", p.media_type AS "mediaType", p.caption,
  p.created_at AS "createdAt", u.username, u.display_name AS "displayName", u.avatar_key AS "avatarKey",
  (SELECT count(*)::int FROM likes l WHERE l.post_id=p.id) AS "likeCount",
  (SELECT count(*)::int FROM comments c WHERE c.post_id=p.id) AS "commentCount",
  EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.user_id=$1) AS "likedByMe"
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
    const { rows } = await pool.query('INSERT INTO users(email, username, display_name, password_hash) VALUES ($1,$2,$3,$4) RETURNING id,email,username,display_name AS "displayName",bio,avatar_key AS "avatarKey"', [normalizedEmail, normalizedUsername, displayName.trim(), passwordHash]);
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
  const { rows } = await pool.query('SELECT id,email,username,display_name AS "displayName",bio,avatar_key AS "avatarKey",password_hash AS "passwordHash" FROM users WHERE email=$1', [normalizedEmail]);
  if (!rows.length || !(await verifyPassword(String(password || ''), rows[0].passwordHash))) return reply.code(401).send({ error: 'Email or password is incorrect.' });
  await createSession(rows[0].id, reply);
  return { user: publicUser(rows[0]) };
});

app.get('/api/auth/me', auth, async request => ({ user: request.user }));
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
  if (purpose === 'message' && !contentType.startsWith('image/')) return reply.code(415).send({ error: 'Message attachments must be images.' });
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
  const { rows } = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.bio,u.avatar_key AS "avatarKey",u.created_at AS "createdAt",
    (SELECT count(*)::int FROM follows f WHERE f.followee_id=u.id) AS "followerCount",
    (SELECT count(*)::int FROM follows f WHERE f.follower_id=u.id) AS "followingCount",
    EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followee_id=u.id) AS "isFollowing"
    FROM users u WHERE u.username=$1`, [request.params.username.toLowerCase(), request.user.id]);
  if (!rows.length) return reply.code(404).send({ error: 'Profile not found.' });
  const user = rows[0];
  const posts = await pool.query(`${postSelect} WHERE p.user_id=$2 ORDER BY p.created_at DESC LIMIT 36`, [request.user.id, user.id]);
  return { profile: { ...publicUser(user), followerCount: user.followerCount, followingCount: user.followingCount, isFollowing: user.isFollowing, isMe: user.id === request.user.id }, posts: posts.rows.map(shapePost) };
});

app.put('/api/profiles/me', stateful, async (request, reply) => {
  const { displayName, bio, avatarKey } = request.body || {};
  if (typeof displayName !== 'string' || displayName.trim().length < 1 || displayName.trim().length > 60) return reply.code(400).send({ error: 'Display name must be 1–60 characters.' });
  if (typeof bio !== 'string' || bio.length > 160) return reply.code(400).send({ error: 'Bio must be 160 characters or fewer.' });
  if (avatarKey) assertOwnedMedia(request.user.id, avatarKey);
  if (avatarKey) await assertUploadedMedia(request.user.id, avatarKey, 'avatar', 8_000_000);
  const { rows } = await pool.query('UPDATE users SET display_name=$2,bio=$3,avatar_key=COALESCE($4,avatar_key) WHERE id=$1 RETURNING id,email,username,display_name AS "displayName",bio,avatar_key AS "avatarKey"', [request.user.id, displayName.trim(), bio.trim(), avatarKey || null]);
  return { user: publicUser(rows[0]) };
});

app.get('/api/search', auth, async request => {
  const q = String(request.query.q || '').trim().replace(/^@/, '').slice(0, 40);
  if (q.length < 2) return { users: [] };
  const { rows } = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.bio,u.avatar_key AS "avatarKey",
    EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$2 AND f.followee_id=u.id) AS "isFollowing"
    FROM users u WHERE u.id<>$2 AND (u.username ILIKE $1 OR u.display_name ILIKE $1) ORDER BY u.username LIMIT 24`, [`%${q}%`, request.user.id]);
  return { users: rows.map(row => ({ ...publicUser(row), isFollowing: row.isFollowing })) };
});

app.get('/api/suggestions', auth, async request => {
  const { rows } = await pool.query(`SELECT u.id,u.username,u.display_name AS "displayName",u.bio,u.avatar_key AS "avatarKey"
    FROM users u WHERE u.id<>$1 AND NOT EXISTS(SELECT 1 FROM follows f WHERE f.follower_id=$1 AND f.followee_id=u.id)
    ORDER BY (SELECT count(*) FROM follows f WHERE f.followee_id=u.id) DESC,u.created_at DESC LIMIT 6`, [request.user.id]);
  return { users: rows.map(publicUser) };
});

app.post('/api/follows/:userId', stateful, async (request, reply) => {
  if (request.params.userId === request.user.id) return reply.code(400).send({ error: 'You cannot follow yourself.' });
  const client = await pool.connect();
  let notification;
  try {
    await client.query('BEGIN');
    const inserted = await client.query('INSERT INTO follows(follower_id,followee_id) SELECT $1,id FROM users WHERE id=$2 ON CONFLICT DO NOTHING RETURNING followee_id', [request.user.id, request.params.userId]);
    if (!inserted.rowCount) { const exists = await client.query('SELECT 1 FROM users WHERE id=$1', [request.params.userId]); if (!exists.rowCount) { await client.query('ROLLBACK'); return reply.code(404).send({ error: 'Account not found.' }); } }
    if (inserted.rowCount) {
      const result = await client.query('INSERT INTO notifications(recipient_id,actor_id,kind) VALUES ($1,$2,\'follow\') RETURNING id,kind,created_at AS "createdAt"', [request.params.userId, request.user.id]);
      notification = result.rows[0];
    }
    await client.query('COMMIT');
    if (notification) sendToUser(request.params.userId, { type: 'notification.new', notification });
    return { following: true };
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
});

app.delete('/api/follows/:userId', stateful, async request => {
  await pool.query('DELETE FROM follows WHERE follower_id=$1 AND followee_id=$2', [request.user.id, request.params.userId]);
  return { following: false };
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
  const { rows } = await pool.query(`${postSelect} WHERE ($2::timestamptz IS NULL OR p.created_at<$2) ORDER BY (SELECT count(*) FROM likes l WHERE l.post_id=p.id) DESC,p.created_at DESC LIMIT $3`, [request.user.id, before, limit]);
  return { posts: rows.map(shapePost), next: rows.length === limit ? rows.at(-1).createdAt : null };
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
  const { rows } = await pool.query(`SELECT n.id,n.kind,n.read_at AS "readAt",n.created_at AS "createdAt",n.post_id AS "postId",u.username,u.display_name AS "displayName",u.avatar_key AS "avatarKey" FROM notifications n LEFT JOIN users u ON u.id=n.actor_id WHERE n.recipient_id=$1 ORDER BY n.created_at DESC LIMIT 60`, [request.user.id]);
  return { notifications: rows.map(row => ({ ...row, actor: row.username ? publicUser(row) : null, avatarKey: undefined })), unreadCount: rows.filter(row => !row.readAt).length };
});
app.post('/api/notifications/read', stateful, async request => {
  await pool.query('UPDATE notifications SET read_at=now() WHERE recipient_id=$1 AND read_at IS NULL', [request.user.id]);
  return { ok: true };
});

app.get('/api/conversations', auth, async request => {
  const { rows } = await pool.query(`SELECT c.id,c.group_name AS "groupName",c.created_at AS "createdAt",peer.id AS "peerId",peer.username,peer.display_name AS "displayName",peer.avatar_key AS "avatarKey",
    last.body AS "lastMessage",last.created_at AS "lastMessageAt",last.media_key AS "lastMediaKey"
    FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=$1
    LEFT JOIN LATERAL (SELECT u.* FROM conversation_members cm JOIN users u ON u.id=cm.user_id WHERE cm.conversation_id=c.id AND cm.user_id<>$1 ORDER BY cm.joined_at LIMIT 1) peer ON true
    LEFT JOIN LATERAL (SELECT body,created_at,media_key FROM messages WHERE conversation_id=c.id ORDER BY created_at DESC LIMIT 1) last ON true
    ORDER BY COALESCE(last.created_at,c.created_at) DESC`, [request.user.id]);
  return { conversations: rows.map(row => ({ id: row.id, createdAt: row.createdAt, isGroup: Boolean(row.groupName), groupName: row.groupName, peer: row.groupName ? { id: row.id, username: row.groupName, displayName: row.groupName, avatarKey: null } : publicUser({ ...row, id: row.peerId }), lastMessage: row.lastMessage, lastMessageAt: row.lastMessageAt, hasMedia: Boolean(row.lastMediaKey) })) };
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

app.post('/api/groups', stateful, async (request, reply) => {
  const name = String(request.body?.name || '').trim().slice(0, 60);
  const usernames = [...new Set((Array.isArray(request.body?.usernames) ? request.body.usernames : []).map(x => String(x).toLowerCase().replace(/^@/, '')).filter(x => /^[a-z0-9_]{3,24}$/.test(x)))];
  if (!name || usernames.length < 2 || usernames.length > 30) return reply.code(400).send({ error: 'Choose a name and between two and thirty members.' });
  const found = await pool.query('SELECT id,username FROM users WHERE username=ANY($1::text[])', [usernames]);
  if (found.rowCount !== usernames.length || found.rows.some(x => x.id === request.user.id)) return reply.code(400).send({ error: 'Check the member usernames. Do not include yourself.' });
  const client = await pool.connect();
  try { await client.query('BEGIN'); const created = await client.query('INSERT INTO conversations(group_name,created_by) VALUES($1,$2) RETURNING id', [name, request.user.id]);
    const ids = [request.user.id, ...found.rows.map(x => x.id)];
    for (const id of ids) await client.query('INSERT INTO conversation_members(conversation_id,user_id) VALUES($1,$2)', [created.rows[0].id, id]);
    await client.query('COMMIT'); return reply.code(201).send({ conversation: { id: created.rows[0].id, groupName: name, isGroup: true } });
  } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
});

async function assertConversationMember(userId, conversationId) {
  const result = await pool.query('SELECT 1 FROM conversation_members WHERE user_id=$1 AND conversation_id=$2', [userId, conversationId]);
  return Boolean(result.rowCount);
}
app.get('/api/conversations/:conversationId/messages', auth, async (request, reply) => {
  if (!(await assertConversationMember(request.user.id, request.params.conversationId))) return reply.code(404).send({ error: 'Conversation not found.' });
  const before = request.query.before ? new Date(request.query.before) : null;
  const { rows } = await pool.query(`SELECT m.id,m.body,m.media_key AS "mediaKey",m.created_at AS "createdAt",m.edited_at AS "editedAt",m.deleted_at AS "deletedAt",u.id AS "userId",u.username,COALESCE((SELECT json_agg(json_build_object('emoji',r.emoji,'userId',r.user_id)) FROM message_reactions r WHERE r.message_id=m.id),'[]'::json) AS reactions FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.conversation_id=$1 AND ($2::timestamptz IS NULL OR m.created_at<$2) ORDER BY m.created_at DESC LIMIT 60`, [request.params.conversationId, before]);
  const shaped = await Promise.all(rows.reverse().map(async row => ({ ...row, body: row.deletedAt ? '' : row.body, mediaKey: row.deletedAt ? null : row.mediaKey, reactions: row.deletedAt ? [] : row.reactions, mediaUrl: row.mediaKey && !row.deletedAt ? await privateMediaUrl(row.mediaKey) : null, isMine: row.userId === request.user.id })));
  return { messages: shaped };
});
app.post('/api/messages/:messageId/reactions', stateful, async (request, reply) => {
  const emoji = String(request.body?.emoji || '');
  if (!['❤️','😂','😮','🙌','😢','✨'].includes(emoji)) return reply.code(400).send({ error: 'Unsupported reaction.' });
  const m = await pool.query('SELECT conversation_id FROM messages WHERE id=$1 AND deleted_at IS NULL', [request.params.messageId]);
  if (!m.rowCount || !(await assertConversationMember(request.user.id, m.rows[0].conversation_id))) return reply.code(404).send({ error: 'Message not found.' });
  const exists = await pool.query('SELECT 1 FROM message_reactions WHERE message_id=$1 AND user_id=$2', [request.params.messageId, request.user.id]);
  if (exists.rowCount) await pool.query('DELETE FROM message_reactions WHERE message_id=$1 AND user_id=$2', [request.params.messageId, request.user.id]);
  else await pool.query('INSERT INTO message_reactions(message_id,user_id,emoji) VALUES($1,$2,$3) ON CONFLICT(message_id,user_id) DO UPDATE SET emoji=EXCLUDED.emoji', [request.params.messageId, request.user.id, emoji]);
  const event={type:'message.reaction',conversationId:m.rows[0].conversation_id,messageId:request.params.messageId,userId:request.user.id,emoji:exists.rowCount?null:emoji};
  const members=await pool.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1',[m.rows[0].conversation_id]);for(const x of members.rows)sendToUser(x.user_id,event);
  return { ok:true };
});
app.patch('/api/messages/:messageId', stateful, async (request, reply) => {
  const body=String(request.body?.body||'').trim(); if(!body||body.length>4000)return reply.code(400).send({error:'Message text must be between 1 and 4000 characters.'});
  const result=await pool.query('UPDATE messages m SET body=$1,edited_at=now() WHERE m.id=$2 AND m.sender_id=$3 AND m.deleted_at IS NULL AND EXISTS(SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=m.conversation_id AND cm.user_id=$3) RETURNING m.conversation_id AS "conversationId",m.id,m.body,m.edited_at AS "editedAt"',[body,request.params.messageId,request.user.id]);
  if(!result.rowCount)return reply.code(404).send({error:'Message not found.'});const row=result.rows[0];const members=await pool.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1',[row.conversationId]);for(const x of members.rows)sendToUser(x.user_id,{type:'message.updated',...row});return {message:row};
});
app.delete('/api/messages/:messageId', stateful, async (request, reply) => {
  const result=await pool.query("UPDATE messages m SET body='Message deleted',media_key=NULL,deleted_at=now(),edited_at=NULL WHERE m.id=$1 AND m.sender_id=$2 AND m.deleted_at IS NULL AND EXISTS(SELECT 1 FROM conversation_members cm WHERE cm.conversation_id=m.conversation_id AND cm.user_id=$2) RETURNING m.conversation_id AS \"conversationId\",m.id,m.deleted_at AS \"deletedAt\"",[request.params.messageId,request.user.id]);
  if(!result.rowCount)return reply.code(404).send({error:'Message not found.'});const row=result.rows[0];const members=await pool.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1',[row.conversationId]);for(const x of members.rows)sendToUser(x.user_id,{type:'message.deleted',...row});return {ok:true};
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
async function emitConversation(conversationId, data, excludeUserId = null) {
  const members=await pool.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1',[conversationId]);
  for(const member of members.rows) if(member.user_id!==excludeUserId)sendToUser(member.user_id,{...data,conversationId});
}
app.get('/api/realtime', { websocket: true }, async (socket, request) => {
  const token = request.cookies?.[cookieName];
  if (!token || (request.headers.origin && !webOrigins.has(request.headers.origin))) return socket.close(1008, 'Unauthorized');
  const { rows } = await pool.query('SELECT user_id AS "userId" FROM sessions WHERE token_hash=$1 AND expires_at>now()', [hashToken(token)]);
  if (!rows.length) return socket.close(1008, 'Session expired');
  const userId = rows[0].userId;
  const set = socketsByUser.get(userId) || new Set(); set.add(socket); socketsByUser.set(userId, set);
  const userConversations=await pool.query('SELECT conversation_id FROM conversation_members WHERE user_id=$1',[userId]);
  for(const c of userConversations.rows){
    const members=await pool.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1',[c.conversation_id]);
    socket.send(JSON.stringify({type:'presence.snapshot',conversationId:c.conversation_id,onlineUserIds:members.rows.filter(m=>socketsByUser.has(m.user_id)).map(m=>m.user_id)}));
    if(set.size===1)emitConversation(c.conversation_id,{type:'presence.changed',userId,online:true},userId).catch(()=>{});
  }
  socket.on('close', () => { set.delete(socket); if (!set.size) { socketsByUser.delete(userId);pool.query('SELECT conversation_id FROM conversation_members WHERE user_id=$1',[userId]).then(r=>Promise.all(r.rows.map(c=>emitConversation(c.conversation_id,{type:'presence.changed',userId,online:false},userId)))).catch(()=>{}); } });
  socket.on('message', async raw => {
    try {
      const message = JSON.parse(raw.toString());
      if (typeof message.conversationId !== 'string') return;
      if (!(await assertConversationMember(userId, message.conversationId))) return socket.send(JSON.stringify({ type: 'error', error: 'Conversation not found.' }));
      if(message.type==='typing.start'||message.type==='typing.stop'){await emitConversation(message.conversationId,{type:message.type,conversationId:message.conversationId,userId},userId);return;}
      if (message.type !== 'message.send') return;
      const body = typeof message.body === 'string' ? message.body.trim() : '';
      const mediaKey = typeof message.mediaKey === 'string' ? message.mediaKey : null;
      if ((!body && !mediaKey) || body.length > 4000) return socket.send(JSON.stringify({ type: 'error', error: 'A message must include text or an image.' }));
      if (mediaKey) await assertUploadedMedia(userId, mediaKey, 'message', 15_000_000);
      const members = await pool.query('SELECT user_id FROM conversation_members WHERE conversation_id=$1', [message.conversationId]);
      const saved = await pool.query('INSERT INTO messages(conversation_id,sender_id,body,media_key) VALUES($1,$2,$3,$4) RETURNING id,body,media_key AS "mediaKey",created_at AS "createdAt"', [message.conversationId, userId, body, mediaKey]);
      const event = { type: 'message.new', conversationId: message.conversationId, message: { ...saved.rows[0], mediaUrl: mediaKey ? await privateMediaUrl(mediaKey) : null, senderId: userId } };
      for (const member of members.rows) {
        sendToUser(member.user_id, event);
        if (member.user_id !== userId) {
          const notification = await pool.query('INSERT INTO notifications(recipient_id,actor_id,kind) VALUES($1,$2,\'message\') RETURNING id,kind,created_at AS "createdAt"', [member.user_id, userId]);
          sendToUser(member.user_id, { type: 'notification.new', notification: notification.rows[0] });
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
    const bytes = await readFile(join(here, '../demo-media', file));
    await ensureCuratedMedia(mediaKey, mime, bytes);
    const posterKey = poster ? `demo/jengram_moments/${poster}` : null;
    if (poster) await ensureCuratedMedia(posterKey, 'image/jpeg', await readFile(join(here, '../demo-media', poster)));
    await pool.query('INSERT INTO posts(user_id,media_key,media_type,caption,poster_key) SELECT $1,$2,$3,$4,$5 WHERE NOT EXISTS (SELECT 1 FROM posts WHERE user_id=$1 AND media_key=$2)', [account.id, mediaKey, type, caption, posterKey]);
  }
}
await pool.query(await readFile(join(here, '../sql/schema.sql'), 'utf8'));
await seedCuratedFeed();
await app.listen({ port: Number(process.env.PORT || 4000), host: '0.0.0.0' });
