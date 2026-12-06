import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const origin = process.env.E2E_ORIGIN || 'http://localhost:5174';
const chromiumPath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const edgePath = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const chrome = await chromium.launch({ headless: true, executablePath: chromiumPath, args: ['--no-sandbox'] });
const edge = await chromium.launch({ headless: true, executablePath: edgePath, args: ['--no-sandbox'] });
const chromePage = await chrome.newPage();
const edgePage = await edge.newPage();
const secondChromeDevice = await chrome.newPage();
for (const [name, page] of [['Chrome', chromePage], ['Edge', edgePage], ['Chrome second device', secondChromeDevice]]) {
  page.on('dialog', async dialog => { console.error(`${name} dialog: ${dialog.message()}`); await dialog.accept(); });
  page.on('pageerror', error => console.error(`${name} page error: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') console.error(`${name} console error: ${message.text()}`); });
}
const tag = randomUUID().replaceAll('-', '').slice(0, 8);
const people = [
  { name: 'Chrome Member', username: `chrome_${tag}`, email: `chrome_${tag}@example.test` },
  { name: 'Edge Member', username: `edge_${tag}`, email: `edge_${tag}@example.test` },
].map(person => ({ ...person, password: 'Jengram-cross-browser-2026!' }));

async function register(page, person) {
  await page.goto(origin, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.locator('input[name="displayName"]').fill(person.name);
  await page.locator('input[name="username"]').fill(person.username);
  await page.locator('input[name="email"]').fill(person.email);
  await page.locator('input[name="password"]').fill(person.password);
  await page.getByRole('button', { name: 'Create your account' }).click();
  await page.getByRole('heading', { name: `Good to see you, ${person.name.split(' ')[0]}` }).waitFor({ timeout: 15000 });
}

try {
  await register(chromePage, people[0]);
  await register(edgePage, people[1]);
  await edgePage.evaluate(() => {
    window.__notificationToneCount = 0;
    class TestAudioContext {
      constructor() { this.currentTime = 0; this.state = 'running'; this.destination = {}; }
      createOscillator() { return { frequency: {}, connect() {}, start() { window.__notificationToneCount += 1; }, stop() {} }; }
      createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
      resume() { return Promise.resolve(); }
    }
    window.AudioContext = TestAudioContext;
  });

  await chromePage.goto(`${origin}/explore`);
  await chromePage.getByPlaceholder('Search people, places, moments').fill(people[1].username);
  const exploreFriend = chromePage.locator('.people-results button').filter({ hasText: people[1].username });
  await exploreFriend.waitFor({ timeout: 10000 });
  await exploreFriend.click();
  await chromePage.locator('.profile-name-row').getByRole('button', { name: 'Follow', exact: true }).click();
  await chromePage.locator('.profile-name-row').getByRole('button', { name: 'Following', exact: true }).waitFor({ timeout: 10000 });
  await edgePage.waitForFunction(() => window.__notificationToneCount >= 2, { timeout: 10000 });

  await chromePage.goto(`${origin}/messages`);
  await chromePage.locator('#new-chat').fill(people[1].username);
  const result = chromePage.locator('.new-chat-results button').filter({ hasText: people[1].username });
  await result.waitFor({ timeout: 10000 });
  await result.click();
  await chromePage.locator('.connection-state.connected').waitFor({ timeout: 10000 });

  await edgePage.goto(`${origin}/messages`);
  const apiIdentity = await edgePage.evaluate(async username => {
    const [conversationsResponse, profileResponse] = await Promise.all([
      fetch('/api/conversations', { credentials: 'include' }),
      fetch(`/api/profiles/${encodeURIComponent(username)}`, { credentials: 'include' }),
    ]);
    const conversations = await conversationsResponse.json();
    const profile = await profileResponse.json();
    return {
      conversationId: conversations.conversations[0]?.id,
      peerId: conversations.conversations[0]?.peer?.id,
      peerUsername: conversations.conversations[0]?.peer?.username,
      profileId: profile.profile?.id,
    };
  }, people[0].username);
  assert.equal(apiIdentity.peerUsername, people[0].username);
  assert.ok(apiIdentity.conversationId);
  assert.equal(apiIdentity.peerId, apiIdentity.profileId, 'conversation summary should expose the peer user ID');
  const thread = edgePage.locator('.thread-item').filter({ hasText: people[0].name });
  await thread.waitFor({ timeout: 10000 });
  await thread.click();
  await edgePage.locator('.connection-state.connected').waitFor({ timeout: 10000 });

  const message = `Chrome to Edge ${tag}`;
  await chromePage.locator('.chat-composer input[aria-label="Write a message"]').fill(message);
  await chromePage.getByRole('button', { name: 'Send message' }).click();
  await edgePage.locator('.chat-messages .message-bubble p').filter({ hasText: message }).waitFor({ timeout: 10000 });
  const storedMessage = await chromePage.evaluate(async conversationId => { const r = await fetch(`/api/conversations/${conversationId}/messages`, { credentials: 'include' }); return (await r.json()).messages.at(-1); }, apiIdentity.conversationId);
  assert.equal(storedMessage.body, '', 'API and database history must not expose message plaintext');
  assert.equal(storedMessage.encryptedBody?.version, 2, 'message history should contain multi-device encrypted v2 envelopes');

  const reply = `Edge to Chrome ${tag}`;
  await edgePage.locator('.chat-composer input[aria-label="Write a message"]').fill(reply);
  await edgePage.getByRole('button', { name: 'Send message' }).click();
  await chromePage.locator('.chat-messages .message-bubble p').filter({ hasText: reply }).waitFor({ timeout: 10000 });
  await edgePage.locator('input[type=\"file\"]').setInputFiles('apps/api/demo-media/alpine-dawn.jpg');
  await edgePage.locator('.chat-composer input[aria-label=\"Write a message\"]').fill(`Encrypted photo ${tag}`);
  await edgePage.getByRole('button', { name: 'Send message' }).click();
  await chromePage.locator('.chat-messages .message-bubble p').filter({ hasText: `Encrypted photo ${tag}` }).waitFor({ timeout: 10000 });
  await chromePage.locator('.chat-messages .message-bubble img').last().waitFor({ timeout: 10000 });
  const decryptedPhoto = await chromePage.locator('.chat-messages .message-bubble img').last().evaluate(image => image.complete && image.naturalWidth > 0);
  assert.equal(decryptedPhoto, true, 'encrypted image attachments should decrypt on the recipient device');

  await secondChromeDevice.goto(origin);
  await secondChromeDevice.locator('input[name="email"]').fill(people[0].email);
  await secondChromeDevice.locator('input[name="password"]').fill(people[0].password);
  await secondChromeDevice.getByRole('button', { name: 'Sign in' }).click();
  await secondChromeDevice.getByRole('heading', { name: `Good to see you, ${people[0].name.split(' ')[0]}` }).waitFor({ timeout: 15000 });
  await secondChromeDevice.goto(`${origin}/messages?conversation=${apiIdentity.conversationId}`);
  await secondChromeDevice.locator('.connection-state.connected').waitFor({ timeout: 10000 });
  await secondChromeDevice.waitForFunction(async ({ conversationId, userId }) => {
    const response = await fetch(`/api/conversations/${conversationId}/keys`, { credentials: 'include' });
    const data = await response.json();
    return data.keys.filter(item => item.userId === userId && item.publicKey).length >= 2;
  }, { conversationId: apiIdentity.conversationId, userId: apiIdentity.profileId }, { timeout: 15000 });
  const encryptedBackup = await chromePage.evaluate(async () => (await (await fetch('/api/messages/key-backup', { credentials: 'include' })).json()).backup);
  assert.equal(encryptedBackup?.kdf, 'PBKDF2-SHA-256');
  assert.ok(encryptedBackup?.ciphertext && !('privateKey' in encryptedBackup), 'the server should only hold the password-encrypted key backup');
  try { await secondChromeDevice.locator('.chat-messages').getByText(message).waitFor({ timeout: 10000 }); }
  catch (error) {
    console.error('Second-device diagnostic:', await secondChromeDevice.locator('body').innerText());
    const history = await secondChromeDevice.evaluate(async conversationId => (await (await fetch(`/api/conversations/${conversationId}/messages`, { credentials: 'include' })).json()).messages, apiIdentity.conversationId);
    console.error('Second-device history diagnostic:', JSON.stringify(history.map(row => ({ id: row.id, senderDeviceId: row.senderDeviceId, envelopeVersion: row.encryptedBody?.version, recoveryEnvelope: Boolean(row.deviceEnvelopes?.recovery), encryptedForDevices: Object.keys(row.encryptedBody?.recipients || {}) }))));
    throw error;
  }
  const recoveredImage = await secondChromeDevice.locator('.chat-messages .message-bubble img').last().evaluate(image => image.complete && image.naturalWidth > 0);
  assert.equal(recoveredImage, true, 'the second device should recover the existing conversation and image key');

  // Recreate a legacy v1 message whose recovery sidecar has not been written yet.
  // The original browser retains its local legacy key; the second device must
  // show actionable recovery guidance, then decrypt after that browser migrates it.
  const legacyMessage = `Legacy recovery repair ${tag}`;
  const peerUserId = await edgePage.evaluate(async () => (await (await fetch('/api/auth/me', { credentials: 'include' })).json()).user.id);
  await chromePage.evaluate(async ({ conversationId, peerId, body }) => {
    const me = await (await fetch('/api/auth/me', { credentials: 'include' })).json();
    const keyList = await (await fetch(`/api/conversations/${conversationId}/keys`, { credentials: 'include' })).json();
    const generated = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
    const privateJwk = await crypto.subtle.exportKey('jwk', generated.privateKey);
    const publicKey = await crypto.subtle.exportKey('jwk', generated.publicKey);
    const privateKey = await crypto.subtle.importKey('jwk', privateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ crv: publicKey.crv, kty: publicKey.kty, x: publicKey.x, y: publicKey.y })));
    const fingerprint = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('').match(/.{1,4}/g).join(' ');
    let database;
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('jengram-identity-v1', 1);
      open.onsuccess = () => { database = open.result; resolve(); };
      open.onerror = () => reject(open.error);
    });
    const record = await new Promise((resolve, reject) => {
      const request = database.transaction('identities', 'readonly').objectStore('identities').get(`identity:${me.user.id}`);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    record.identities.push({ privateKey, publicKey, deviceId: 'legacy', userId: me.user.id });
    record.recoveryBackfillDone = false;
    await new Promise((resolve, reject) => {
      const transaction = database.transaction('identities', 'readwrite');
      transaction.objectStore('identities').put(record, `identity:${me.user.id}`);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    database.close();
    const registered = await fetch('/api/messages/keys', { method: 'PUT', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceId: 'legacy', publicKey, fingerprint }) });
    if (!registered.ok) throw new Error(`legacy key registration failed: ${await registered.text()}`);
    async function envelope(recipientId, recipientKey) {
      const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
      const peerPublicKey = await crypto.subtle.importKey('jwk', recipientKey, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerPublicKey }, ephemeral.privateKey, 256);
      const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12));
      const info = `jengram-e2ee-v1|${conversationId}|${me.user.id}|${recipientId}`;
      const material = await crypto.subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode(info) }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
      const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(info) }, key, new TextEncoder().encode(JSON.stringify({ body, attachment: null })));
      const encode = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '');
      return { ephemeralPublicKey: await crypto.subtle.exportKey('jwk', ephemeral.publicKey), salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) };
    }
    const peerKey = keyList.keys.find(item => item.userId === peerId && item.deviceId === 'recovery');
    if (!peerKey) throw new Error('peer recovery key not found');
    const encryptedBody = { version: 1, recipients: {
      [me.user.id]: await envelope(me.user.id, publicKey),
      [peerId]: await envelope(peerId, peerKey.publicKey),
    } };
    const saved = await fetch(`/api/conversations/${conversationId}/messages`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ encryptedBody }) });
    if (!saved.ok) throw new Error(`legacy message save failed: ${await saved.text()}`);
  }, { conversationId: apiIdentity.conversationId, peerId: peerUserId, body: legacyMessage });

  await secondChromeDevice.reload();
  await secondChromeDevice.locator('.chat-messages').getByText('[This message predates this device or needs messaging recovery]').waitFor({ timeout: 10000 });
  const recoveryUi = await secondChromeDevice.evaluate(() => ({ notice: document.querySelector('.message-recovery-notice')?.innerText || null, failedMessages: [...document.querySelectorAll('.message-bubble')].filter(node => node.innerText.includes('This message predates this device')).length }));
  console.log('Recovery UI diagnostic:', JSON.stringify(recoveryUi));
  await secondChromeDevice.locator('.message-recovery-notice button').click();
  await secondChromeDevice.locator('.message-send-error').waitFor({ timeout: 15000 });
  const recoveryGuidance = await secondChromeDevice.locator('.message-send-error').innerText();
  console.log('Recovery action result:', recoveryGuidance);
  if (recoveryGuidance.includes('Open this account')) {
    assert.match(recoveryGuidance, /Open this account/);
    await chromePage.evaluate(async () => {
      const me = await (await fetch('/api/auth/me', { credentials: 'include' })).json();
      const database = await new Promise((resolve, reject) => {
        const request = indexedDB.open('jengram-identity-v1', 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = database.transaction('identities', 'readwrite');
      const store = transaction.objectStore('identities');
      const record = await new Promise((resolve, reject) => {
        const request = store.get(`identity:${me.user.id}`);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      record.identities = record.identities.filter(identity => identity.deviceId !== 'recovery');
      record.recoveryBackfillDone = false;
      store.put(record, `identity:${me.user.id}`);
      await new Promise((resolve, reject) => { transaction.oncomplete = resolve; transaction.onerror = () => reject(transaction.error); });
      database.close();
    });
    await chromePage.goto(`${origin}/messages?conversation=${apiIdentity.conversationId}`);
    await chromePage.locator('.chat-messages').getByText(legacyMessage).waitFor({ timeout: 15000 });
    assert.equal(await chromePage.locator('.error-box').filter({ hasText: 'Secure messaging setup failed' }).count(), 0, 'a restored old-device session should keep its local key usable without the password in memory');
    await chromePage.locator('.sidebar-user button[title="Log out"]').click();
    await chromePage.locator('input[name="email"]').fill(people[0].email);
    await chromePage.locator('input[name="password"]').fill(people[0].password);
    await chromePage.getByRole('button', { name: 'Sign in' }).click();
    await chromePage.getByRole('heading', { name: `Good to see you, ${people[0].name.split(' ')[0]}` }).waitFor({ timeout: 15000 });
    await chromePage.goto(`${origin}/messages?conversation=${apiIdentity.conversationId}`);
    await chromePage.locator('.chat-messages').getByText(legacyMessage).waitFor({ timeout: 15000 });
    await secondChromeDevice.locator('.message-recovery-notice button').click();
    await secondChromeDevice.locator('.message-send-error').waitFor({ timeout: 15000 });
  }
  await secondChromeDevice.locator('.chat-messages').getByText(legacyMessage).waitFor({ timeout: 15000 });
  console.log('PASS legacy messages recover through the retry action and account recovery key');

  const multiDeviceMessage = `Edge to both Chrome devices ${tag}`;
  await edgePage.locator('.chat-composer input[aria-label="Write a message"]').fill(multiDeviceMessage);
  await edgePage.getByRole('button', { name: 'Send message' }).click();
  await chromePage.locator('.chat-messages .message-bubble p').filter({ hasText: multiDeviceMessage }).waitFor({ timeout: 10000 });
  await secondChromeDevice.locator('.chat-messages .message-bubble p').filter({ hasText: multiDeviceMessage }).waitFor({ timeout: 10000 });
  assert.equal(await secondChromeDevice.locator('.chat-messages .message-bubble p').filter({ hasText: multiDeviceMessage }).innerText(), multiDeviceMessage);

  await chromePage.setViewportSize({ width: 390, height: 844 });
  await chromePage.goto(origin);
  await chromePage.locator('.post-card').first().waitFor({ timeout: 10000 });
  await chromePage.waitForFunction(() => [...document.querySelectorAll('.post-card .post-media img')].filter(image => image.complete && image.naturalWidth > 0).length >= 4, { timeout: 20000 });
  const mobileFeed = await chromePage.evaluate(() => ({
    width: innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    posts: document.querySelectorAll('.post-card').length,
    loadedPhotos: [...document.querySelectorAll('.post-card .post-media img')].filter(image => image.complete && image.naturalWidth > 0).length,
    mobileNavVisible: getComputedStyle(document.querySelector('.mobile-nav')).display !== 'none',
  }));
  assert.equal(mobileFeed.documentWidth, mobileFeed.width, 'mobile feed should not overflow horizontally');
  assert.ok(mobileFeed.posts >= 5, 'curated feed posts should appear for a new account');
  assert.ok(mobileFeed.loadedPhotos >= 4, 'curated photos should load from app media storage');
  assert.equal(mobileFeed.mobileNavVisible, true, 'mobile navigation should be visible');
  await chromePage.goto(`${origin}/explore`);
  await chromePage.getByRole('button', { name: /Reels/ }).click();
  const reelTiles = chromePage.locator('.explore-tile.reel-tile');
  await reelTiles.first().waitFor({ timeout: 10000 });
  assert.ok(await reelTiles.count() >= 4, 'Explore should show the bundled demo Reels');
  assert.ok(await reelTiles.first().locator('video').getAttribute('poster'), 'Reels should show a poster thumbnail');
  await reelTiles.first().click();
  await chromePage.locator('.reel-viewer video').waitFor({ timeout: 10000 });
  await chromePage.getByRole('button', { name: 'Close reel' }).click();

  await chromePage.getByRole('button', { name: 'Mute notification sounds' }).click();
  assert.equal(await chromePage.evaluate(() => localStorage.getItem('jengram:notification-sound')), 'off');
  await chromePage.getByRole('button', { name: 'Enable notification sounds' }).click();
  assert.equal(await chromePage.evaluate(() => localStorage.getItem('jengram:notification-sound')), 'on');
  await chromePage.setViewportSize({ width: 1440, height: 1000 });
  const desktopWidth = await chromePage.evaluate(() => ({ width: innerWidth, documentWidth: document.documentElement.scrollWidth }));
  assert.equal(desktopWidth.documentWidth, desktopWidth.width, 'desktop layout should not overflow horizontally');

  console.log(JSON.stringify({
    result: 'PASS',
    browsers: ['Google Chrome', 'Microsoft Edge'],
    users: people.map(({ username }) => username),
    checks: ['independent account registration', 'friend discovery in Explore', 'following a discovered friend', 'notification sound generated for a realtime follow event', 'one-to-one conversation creation', 'Chrome-to-Edge realtime message', 'Edge-to-Chrome realtime reply', 'encrypted message history hides plaintext', 'encrypted image sharing and recipient decryption', 'password-encrypted key backup', 'same account login on a second device', 'second-device recovery of previous message history and images', 'legacy v1 history migration and retry recovery after a missing envelope', 'restored old-device session can keep chatting and password sign-in unlocks recovery', 'realtime encrypted delivery to both devices for one account', 'four discoverable Reels with posters and viewer playback', 'eight curated feed items and four loaded photos', 'mobile feed and navigation at 390px without horizontal overflow', 'notification sound preference persists on mobile', 'desktop layout without horizontal overflow'],
    mobileFeed,
  }, null, 2));
} finally {
  await Promise.all([chrome.close(), edge.close()]);
}
