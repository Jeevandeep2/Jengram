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

async function readIdentity(userId) {
  const db = await openVault();
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName, 'readonly').objectStore(storeName).get(`identity:${userId}`);
    request.onsuccess = () => { db.close(); resolve(request.result || null); };
    request.onerror = () => { db.close(); reject(request.error); };
  });
}

async function saveIdentity(userId, value) {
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

async function createMessagingIdentity(userId) {
  let identity = await readIdentity(userId);
  if (!identity) {
    const generated = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const [privateJwk, publicKey] = await Promise.all([
      crypto.subtle.exportKey('jwk', generated.privateKey),
      crypto.subtle.exportKey('jwk', generated.publicKey),
    ]);
    const privateKey = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    identity = { privateKey, publicKey };
    await saveIdentity(userId, identity);
  }
  const keyFingerprint = await fingerprint(identity.publicKey);
  await api('/messages/keys', { method: 'PUT', body: { publicKey: identity.publicKey, fingerprint: keyFingerprint } });
  return { ...identity, fingerprint: keyFingerprint, userId };
}

export function ensureMessagingIdentity(userId) {
  if (!identitySetup.has(userId)) {
    const pending = createMessagingIdentity(userId).finally(() => identitySetup.delete(userId));
    identitySetup.set(userId, pending);
  }
  return identitySetup.get(userId);
}

export async function getConversationKeys(conversationId) {
  const result = await api(`/conversations/${conversationId}/keys`);
  return Object.fromEntries(result.keys.map(item => [item.userId, item]));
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

async function encryptForRecipient(payload, conversationId, senderId, recipientId, recipientPublicKey) {
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('jwk', recipientPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []) }, ephemeral.privateKey, 256);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const info = `jengram-e2ee-v1|${conversationId}|${senderId}|${recipientId}`;
  const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode(info) }, hkdfKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(info) }, key, encoder.encode(JSON.stringify(payload)));
  return { ephemeralPublicKey: await crypto.subtle.exportKey('jwk', ephemeral.publicKey), salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) };
}

export async function encryptMessage(payload, conversationId, senderId, keyDirectory) {
  const recipients = {};
  for (const [recipientId, item] of Object.entries(keyDirectory)) {
    if (!item?.publicKey) throw new Error('Your friend’s secure chat key is not ready yet. Ask them to sign in to Jengram once; their key is prepared automatically. Your draft is still here.');
    recipients[recipientId] = await encryptForRecipient(payload, conversationId, senderId, recipientId, item.publicKey);
  }
  return { version: 1, recipients };
}

async function decryptPayload(message, identity) {
  const recipientId = identity.userId;
  const envelope = message.encryptedBody?.recipients?.[recipientId];
  if (!envelope) throw new Error('This device does not have a decryption key for this message.');
  const senderId = message.senderId || message.userId;
  const ephemeral = await crypto.subtle.importKey('jwk', envelope.ephemeralPublicKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: ephemeral }, identity.privateKey, 256);
  const info = `jengram-e2ee-v1|${message.conversationId}|${senderId}|${recipientId}`;
  const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: decode(envelope.salt), info: encoder.encode(info) }, hkdfKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(envelope.iv), additionalData: encoder.encode(info) }, key, decode(envelope.ciphertext));
  return JSON.parse(new TextDecoder().decode(plaintext));
}

export async function decryptMessage(message, identity) {
  if (!message.encryptedBody) return message;
  try {
    const payload = await decryptPayload(message, identity);
    let mediaUrl = null;
    if (message.mediaUrl && payload.attachment) {
      const response = await fetch(message.mediaUrl, { credentials: 'include' });
      if (!response.ok) throw new Error('The encrypted attachment is unavailable.');
      const key = await crypto.subtle.importKey('raw', decode(payload.attachment.key), 'AES-GCM', false, ['decrypt']);
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(payload.attachment.iv) }, key, await response.arrayBuffer());
      mediaUrl = URL.createObjectURL(new Blob([bytes], { type: payload.attachment.mimeType }));
    }
    return { ...message, body: payload.body || '', mediaUrl, encrypted: true };
  } catch (error) {
    return { ...message, body: '[Unable to decrypt on this device]', mediaUrl: null, encrypted: true, decryptError: error.message };
  }
}
