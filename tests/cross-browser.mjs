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
const tag = randomUUID().replaceAll('-', '').slice(0, 8);
const people = [
  { name: 'Chrome Member', username: `chrome_${tag}`, email: `chrome_${tag}@example.test` },
  { name: 'Edge Member', username: `edge_${tag}`, email: `edge_${tag}@example.test` },
].map(person => ({ ...person, password: 'Jengram-cross-browser-2026!' }));

async function register(page, person) {
  await page.goto(origin);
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
      peerId: conversations.conversations[0]?.peer?.id,
      peerUsername: conversations.conversations[0]?.peer?.username,
      profileId: profile.profile?.id,
    };
  }, people[0].username);
  assert.equal(apiIdentity.peerUsername, people[0].username);
  assert.equal(apiIdentity.peerId, apiIdentity.profileId, 'conversation summary should expose the peer user ID');
  const thread = edgePage.locator('.thread-item').filter({ hasText: people[0].name });
  await thread.waitFor({ timeout: 10000 });
  await thread.click();
  await edgePage.locator('.connection-state.connected').waitFor({ timeout: 10000 });

  const message = `Chrome to Edge ${tag}`;
  await chromePage.locator('.chat-composer input[placeholder="Write a message…"]').fill(message);
  await chromePage.getByRole('button', { name: 'Send message' }).click();
  await edgePage.locator('.chat-messages .message-bubble p').filter({ hasText: message }).waitFor({ timeout: 10000 });

  const reply = `Edge to Chrome ${tag}`;
  await edgePage.locator('.chat-composer input[placeholder="Write a message…"]').fill(reply);
  await edgePage.getByRole('button', { name: 'Send message' }).click();
  await chromePage.locator('.chat-messages .message-bubble p').filter({ hasText: reply }).waitFor({ timeout: 10000 });

  console.log(JSON.stringify({
    result: 'PASS',
    browsers: ['Google Chrome', 'Microsoft Edge'],
    users: people.map(({ username }) => username),
    checks: ['independent account registration', 'one-to-one conversation creation', 'Chrome-to-Edge realtime message', 'Edge-to-Chrome realtime reply'],
  }, null, 2));
} finally {
  await Promise.all([chrome.close(), edge.close()]);
}
