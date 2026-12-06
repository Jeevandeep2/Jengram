import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
export const cookieName = 'jengram_session';
export const hashToken = value => createHash('sha256').update(value).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const key = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${Buffer.from(key).toString('hex')}`;
}

export async function verifyPassword(password, encoded) {
  const [scheme, salt, expected] = (encoded || '').split('$');
  if (scheme !== 'scrypt' || !salt || !expected) return false;
  const actual = Buffer.from(await scrypt(password, salt, 64));
  const known = Buffer.from(expected, 'hex');
  return actual.length === known.length && timingSafeEqual(actual, known);
}

export function createSessionToken() { return randomBytes(32).toString('base64url'); }
export const sessionExpiry = () => new Date(Date.now() + Number(process.env.SESSION_DAYS || 30) * 86400000);
export function cookieOptions() {
  return { path: '/', httpOnly: true, secure: process.env.COOKIE_SECURE === 'true' || process.env.NODE_ENV === 'production', sameSite: 'lax', maxAge: Number(process.env.SESSION_DAYS || 30) * 86400 };
}

export function isTrustedOrigin(request, origin, configuredOrigins = []) {
  if (!origin) return true;
  if (configuredOrigins.has?.(origin) || configuredOrigins.includes?.(origin)) return true;
  try {
    const parsed = new URL(origin);
    const requestHost = String(request.headers.host || '').toLowerCase();
    const requiresHttps = process.env.NODE_ENV === 'production' || process.env.COOKIE_SECURE === 'true';
    return parsed.origin === origin && parsed.host.toLowerCase() === requestHost && (!requiresHttps || parsed.protocol === 'https:');
  } catch { return false; }
}

export async function authenticate(request, reply) {
  const token = request.cookies?.[cookieName];
  if (!token) return reply.code(401).send({ error: 'Sign in to continue.' });
  const result = await request.server.db.query(
    `SELECT u.id, u.email, u.username, u.display_name AS "displayName", u.bio, u.website, u.is_private AS "isPrivate", u.is_admin AS "isAdmin", u.avatar_key AS "avatarKey"
     FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]);
  if (!result.rowCount) {
    reply.clearCookie(cookieName, cookieOptions());
    return reply.code(401).send({ error: 'Your session expired. Please sign in again.' });
  }
  request.user = result.rows[0];
}

export async function requireSameOrigin(request, reply) {
  const origin = request.headers.origin;
  const allowedOrigins = new Set((process.env.WEB_ORIGIN || 'http://localhost:5173').split(',').map(value => value.trim()).filter(Boolean));
  if (!isTrustedOrigin(request, origin, allowedOrigins)) {
    return reply.code(403).send({ error: 'This request came from an untrusted origin.' });
  }
}
