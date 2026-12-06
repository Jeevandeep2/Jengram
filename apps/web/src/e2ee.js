import { api } from './api.js';

const databaseName = 'jengram-identity-v1';
const storeName = 'identities';
const encoder = new TextEncoder();
const identitySetup = new Map();

function openVault() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readIdentityRecord(userId) {
  const db = await openVault();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(`identity:${userId}`);
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function saveIdentityRecord(userId, value) {
  const db = await openVault();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, 'readwrite');
    transaction.objectStore(storeName).put(value, `identity:${userId}`);
    transaction.oncomplete = () => { db.close(); resolve(); };
    transaction.onerror = () => { db.close(); reject(transaction.error); };
  });
}

const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - value.length % 4) % 4)), char => char.charCodeAt(0));
const canonicalPublicKey = key => JSON.stringify({ crv: key.crv, kty: key.kty, x: key.x, y: key.y });

async function fingerprint(publicKey) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(canonicalPublicKey(publicKey)));
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('').match(/.{1,4}/g).join(' ');
}

function normalizeIdentityRecord(value) {
  if (Array.isArray(value?.identities)) return { identities: value.identities, recoveryBackfillDone: Boolean(value.recoveryBackfillDone) };
  if (value?.privateKey && value?.publicKey) return { identities: [{ ...value, deviceId: value.deviceId || 'legacy' }], recoveryBackfillDone: false };
  return { identities: [], recoveryBackfillDone: false };
}

async function createIdentity(deviceId) {
  const generated = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const [privateJwk, publicKey] = await Promise.all([
    crypto.subtle.exportKey('jwk', generated.privateKey),
    crypto.subtle.exportKey('jwk', generated.publicKey),
  ]);
  const privateKey = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return { identity: { privateKey, publicKey, deviceId }, privateJwk };
}

async function deriveBackupKey(password, salt) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600000 }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptBackup(userId, identity, privateJwk, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveBackupKey(password, salt);
  const additionalData = encoder.encode(`jengram-key-backup-v1|${userId}|recovery`);
  const backupPayload = JSON.stringify({ privateJwk, publicKey: identity.publicKey, deviceId: 'recovery' });
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, encoder.encode(backupPayload));
  return { version: 1, kdf: 'PBKDF2-SHA-256', iterations: 600000, deviceId: 'recovery', publicKey: identity.publicKey, salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) };
}

async function decryptBackup(userId, backup, password) {
  if (backup?.version !== 1 || backup?.kdf !== 'PBKDF2-SHA-256' || backup?.iterations !== 600000 || backup?.deviceId !== 'recovery' || typeof backup.salt !== 'string' || typeof backup.iv !== 'string' || typeof backup.ciphertext !== 'string') throw new Error('The encrypted messaging recovery backup is invalid.');
  if (!password) throw new Error('Sign in with your password to unlock this account’s encrypted messaging recovery key.');
  const key = await deriveBackupKey(password, decode(backup.salt));
  const additionalData = encoder.encode(`jengram-key-backup-v1|${userId}|recovery`);
  let value;
  try {
    const cleartext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(backup.iv), additionalData }, key, decode(backup.ciphertext));
    value = JSON.parse(new TextDecoder().decode(cleartext));
  } catch { throw new Error('That password could not unlock the encrypted messaging recovery key. Sign in again with the correct password.'); }
  if (canonicalPublicKey(value.publicKey) !== canonicalPublicKey(backup.publicKey) || value.deviceId !== 'recovery') throw new Error('The encrypted messaging recovery backup is invalid.');
  const keyFingerprint = await fingerprint(value.publicKey);
  const privateKey = await crypto.subtle.importKey('jwk', value.privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return { privateKey, publicKey: value.publicKey, deviceId: 'recovery', fingerprint: keyFingerprint, userId };
}

async function createRecoveryEnvelope(message, identities, recipient) {
  for (const identity of identities) {
    try {
      const payload = await decryptPayload(message, identity);
      return encryptForRecipient(payload, message.conversationId, message.senderId || message.userId, message.senderDeviceId || 'legacy', identity.userId, recipient.deviceId, recipient.publicKey);
    } catch { /* try another locally available identity */ }
  }
  return null;
}

async function backfillRecoveryEnvelopes(userId, identities, recovery) {
  let complete = true;
  const { conversations } = await api('/conversations');
  for (const conversation of conversations) {
    let before = '';
    while (true) {
      const query = before ? `?before=${encodeURIComponent(before)}` : '';
      const { messages } = await api(`/conversations/${conversation.id}/messages${query}`);
      if (!messages.length) break;
      const pending = [];
      for (const message of messages) {
        if (message.deviceEnvelopes?.recovery) continue;
        const envelope = await createRecoveryEnvelope(message, identities, recovery);
        if (envelope) pending.push({ messageId: message.id, envelope: { ...envelope, version: 2 } });
        else complete = false;
      }
      if (pending.length) await api(`/conversations/${conversation.id}/recovery-envelopes`, { method: 'PUT', body: { envelopes: pending } });
      if (messages.length < 60) break;
      before = messages[0].createdAt;
    }
  }
  return complete;
}

async function registerIdentity(identity, userId) {
  const keyFingerprint = identity.fingerprint || await fingerprint(identity.publicKey);
  await api('/messages/keys', { method: 'PUT', body: { deviceId: identity.deviceId, publicKey: identity.publicKey, fingerprint: keyFingerprint } });
  return { ...identity, fingerprint: keyFingerprint, userId };
}

async function createMessagingIdentities(userId, password, { forceRecoveryBackfill = false } = {}) {
  const record = normalizeIdentityRecord(await readIdentityRecord(userId));
  let identities = record.identities.map(identity => ({ ...identity, userId, deviceId: identity.deviceId || 'legacy' }));
  const { backup } = await api('/messages/key-backup');
  let createdRecovery = false;
  if (backup) {
    if (password && !identities.some(identity => identity.deviceId === 'recovery')) {
      identities.push(await decryptBackup(userId, backup, password));
    }
  } else if (password && !identities.some(identity => identity.deviceId === 'recovery')) {
    const { identity, privateJwk } = await createIdentity('recovery');
    const encryptedBackup = await encryptBackup(userId, identity, privateJwk, password);
    await api('/messages/key-backup', { method: 'PUT', body: { backup: encryptedBackup } });
    identities.push({ ...identity, fingerprint: await fingerprint(identity.publicKey), userId });
    createdRecovery = true;
  }
  if (!identities.length) {
    const { identity } = await createIdentity(backup ? crypto.randomUUID() : password ? 'recovery' : crypto.randomUUID());
    identities.push({ ...identity, userId });
  }
  if (backup && !record.identities.length && !identities.some(identity => identity.deviceId !== 'recovery')) {
    const { identity } = await createIdentity(crypto.randomUUID());
    identities.push({ ...identity, userId });
  }
  identities = await Promise.all(identities.map(identity => registerIdentity(identity, userId)));
  let recoveryBackfillDone = record.recoveryBackfillDone;
  if ((!recoveryBackfillDone || forceRecoveryBackfill) && identities.some(identity => identity.deviceId === 'legacy') && identities.some(identity => identity.deviceId === 'recovery')) {
    try {
      recoveryBackfillDone = await backfillRecoveryEnvelopes(userId, identities, identities.find(identity => identity.deviceId === 'recovery'));
    } catch {
      // Backfill is repairable and must not prevent otherwise usable secure chat.
      recoveryBackfillDone = false;
    }
  }
  await saveIdentityRecord(userId, { identities, recoveryBackfillDone });
  return identities;
}

export function ensureMessagingIdentity(userId, password) {
  if (!identitySetup.has(userId)) {
    const pending = createMessagingIdentities(userId, password).finally(() => identitySetup.delete(userId));
    identitySetup.set(userId, pending);
  }
  return identitySetup.get(userId);
}

export async function retryMessagingRecovery(userId) {
  const pending = identitySetup.get(userId);
  if (pending) await pending;
  const identities = await createMessagingIdentities(userId, null, { forceRecoveryBackfill: true });
  return { identities, hasLegacyKey: identities.some(identity => identity.deviceId === 'legacy') };
}

export function activeMessagingIdentity(identities) {
  return [...identities].reverse().find(identity => !['legacy', 'recovery'].includes(identity.deviceId))
    || identities.find(identity => identity.deviceId === 'recovery')
    || identities[0];
}

export async function getConversationKeys(conversationId) {
  const result = await api(`/conversations/${conversationId}/keys`);
  return Object.fromEntries(result.keys.map(item => [`${item.userId}:${item.deviceId}`, item]));
}

export async function encryptAttachment(file) {
  const fileKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await crypto.subtle.importKey('raw', fileKey, 'AES-GCM', false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, await file.arrayBuffer());
  return {
    file: new File([ciphertext], 'encrypted-attachment.bin', { type: 'application/octet-stream' }),
    metadata: { key: encode(fileKey), iv: encode(iv), mimeType: file.type || 'application/octet-stream' },
  };
}

async function encryptForRecipient(payload, conversationId, senderId, senderDeviceId, recipientId, recipientDeviceId, recipientPublicKey) {
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('jwk', recipientPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, ephemeral.privateKey, 256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const info = `jengram-e2ee-v2|${conversationId}|${senderId}|${senderDeviceId}|${recipientId}|${recipientDeviceId}`;
  const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(info) }, hkdfKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(info) }, key, encoder.encode(JSON.stringify(payload)));
  return { version: 2, ephemeralPublicKey: await crypto.subtle.exportKey('jwk', ephemeral.publicKey), salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) };
}

export async function encryptMessage(payload, conversationId, senderId, senderDeviceId, keyDirectory) {
  const recipients = {};
  for (const item of Object.values(keyDirectory)) {
    if (!item?.publicKey) throw new Error('Your friend’s secure chat key is not ready yet. Ask them to sign in to Jengram once; their key is prepared automatically. Your draft is still here.');
    const recipient = `${item.userId}:${item.deviceId}`;
    recipients[recipient] = await encryptForRecipient(payload, conversationId, senderId, senderDeviceId, item.userId, item.deviceId, item.publicKey);
  }
  return { version: 2, senderDeviceId, recipients };
}

async function decryptPayload(message, identity) {
  const recipientId = identity.userId;
  const recipientDeviceId = identity.deviceId || 'legacy';
  const recoveryEnvelope = message.deviceEnvelopes?.[recipientDeviceId];
  const envelope = recoveryEnvelope || (message.encryptedBody?.version === 2
    ? message.encryptedBody?.recipients?.[`${recipientId}:${recipientDeviceId}`]
    : message.encryptedBody?.recipients?.[recipientId]);
  if (!envelope) throw new Error('No key envelope for this device.');
  const version = recoveryEnvelope ? 2 : message.encryptedBody?.version;
  const senderId = message.senderId || message.userId;
  const ephemeral = await crypto.subtle.importKey('jwk', envelope.ephemeralPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: ephemeral }, identity.privateKey, 256);
  const info = version === 2
    ? `jengram-e2ee-v2|${message.conversationId}|${senderId}|${message.senderDeviceId || message.encryptedBody.senderDeviceId}|${recipientId}|${recipientDeviceId}`
    : `jengram-e2ee-v1|${message.conversationId}|${senderId}|${recipientId}`;
  const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: decode(envelope.salt), info: encoder.encode(info) }, hkdfKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(envelope.iv), additionalData: encoder.encode(info) }, key, decode(envelope.ciphertext));
  return JSON.parse(new TextDecoder().decode(plaintext));
}

export async function decryptMessage(message, identity) {
  if (!message.encryptedBody) return message;
  const identities = Array.isArray(identity) ? identity : [identity];
  let payload; let lastError; let decryptedBy;
  for (const candidate of identities) {
    try { payload = await decryptPayload(message, candidate); decryptedBy = candidate; break; }
    catch (error) { lastError = error; }
  }
  try {
    if (!payload) throw lastError || new Error('No messaging key is available on this device.');
    let mediaUrl = null;
    if (message.mediaUrl && payload.attachment) {
      const response = await fetch(message.mediaUrl, { credentials: 'include' });
      if (!response.ok) throw new Error('The encrypted attachment is unavailable.');
      const key = await crypto.subtle.importKey('raw', decode(payload.attachment.key), 'AES-GCM', false, ['decrypt']);
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(payload.attachment.iv) }, key, await response.arrayBuffer());
      mediaUrl = URL.createObjectURL(new Blob([bytes], { type: payload.attachment.mimeType }));
    }
    return { ...message, body: payload.body || '', mediaUrl, encrypted: true, decryptedBy: decryptedBy?.deviceId };
  } catch (error) {
    return { ...message, body: '[This message predates this device or needs messaging recovery]', mediaUrl: null, encrypted: true, decryptError: error.message };
  }
}
