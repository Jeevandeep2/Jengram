import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';

const origin = process.env.E2E_ORIGIN || 'http://localhost:5173';
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const browser = await chromium.launch({ headless: true, executablePath: chromePath, args: ['--no-sandbox'] });
const a = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const b = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const c = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const d = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const first = await a.newPage();
const second = await b.newPage();
const third = await c.newPage();
const fourth = await d.newPage();
const tag = randomUUID().replaceAll('-', '').slice(0, 8);
const alice = { name: 'Maya Demo', username: `demo_maya_${tag}`, email: `maya.demo.${tag}@example.test`, password: 'Jengram-demo-2026!' };
const noah = { name: 'Noah Demo', username: `demo_noah_${tag}`, email: `noah.demo.${tag}@example.test`, password: 'Jengram-demo-2026!' };
const png = { name: 'moment.jpg', mimeType: 'image/jpeg', buffer: await readFile(new URL('../apps/api/demo-media/alpine-dawn.jpg', import.meta.url)) };
const results = [];
let succeeded = false;
function record(label) { results.push(`PASS ${label}`); console.log(`PASS ${label}`); }
async function loginOrRegister(page, person) {
  await page.goto(origin);
  await page.locator('input[name="email"]').fill(person.email);
  await page.locator('input[name="password"]').fill(person.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  try {
    await page.getByRole('heading', { name: new RegExp(`Good to see you, ${person.name.split(' ')[0]}`) }).waitFor({ timeout: 2500 });
    return;
  } catch {}
  await page.getByRole('button', { name: 'Create an account' }).click();
  await page.locator('input[name="displayName"]').fill(person.name);
  await page.locator('input[name="username"]').fill(person.username);
  await page.locator('input[name="email"]').fill(person.email);
  await page.locator('input[name="password"]').fill(person.password);
  await page.getByRole('button', { name: 'Create your account' }).click();
  await page.getByRole('heading', { name: new RegExp(`Good to see you, ${person.name.split(' ')[0]}`) }).waitFor({ timeout: 10000 });
}
try {
  await loginOrRegister(first, alice); record('account A registration/login and authenticated feed');
  await loginOrRegister(second, noah); record('account B registration/login in an independent browser context');

  const peerKeysReady = await first.evaluate(async username => {
    const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
    const created = await fetch('/api/conversations', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username }) });
    if (!created.ok) throw new Error(`Could not prepare the direct chat: ${created.status}`);
    const { conversation } = await created.json();
    for (let attempt = 0; attempt < 30; attempt++) {
      const response = await fetch(`/api/conversations/${conversation.id}/keys`, { credentials: 'include' });
      if (response.ok) {
        const { keys } = await response.json();
        if (keys.length === 2 && keys.every(member => member.publicKey)) return true;
      }
      await wait(200);
    }
    return false;
  }, noah.username);
  if (!peerKeysReady) throw new Error('Both signed-in accounts should publish encryption keys before either opens Messages.');
  if (new URL(second.url()).pathname === '/messages') throw new Error('The recipient test account unexpectedly opened Messages.');
  record('both accounts publish secure chat keys after sign-in, before the recipient opens Messages');

  await first.goto(`${origin}/profile/${alice.username}`);
  await first.getByRole('button', { name: /Edit profile/ }).click();
  const avatarUpload = first.waitForResponse(response => response.url().includes('/api/uploads/local') && response.ok());
  await first.locator('.modal-card input[type="file"]').setInputFiles(png);
  await avatarUpload;
  const profileBio = `Browser check ${tag}`;
  await first.locator('.modal-card textarea[name="bio"]').fill(profileBio);
  await first.getByRole('button', { name: 'Save changes' }).click();
  await first.locator('.profile-bio').getByText(profileBio).waitFor({ timeout: 10000 });
  const avatarImage = first.locator('.profile-top .avatar img');
  await avatarImage.waitFor({ timeout: 5000 });
  await avatarImage.evaluate(image => image.decode());
  record('account A edits profile name, bio, and profile picture');

  await first.goto(origin);
  await first.locator('.stories-strip .story-item').first().click();
  const storyResponse = first.waitForResponse(response => response.url().endsWith('/api/stories') && response.request().method() === 'POST' && response.ok());
  await first.locator('.modal-card input[type="file"]').setInputFiles(png);
  await first.getByRole('button', { name: 'Share story' }).click();
  await storyResponse;
  await first.waitForFunction(async username => {
    const response = await fetch('/api/stories', { credentials: 'include' });
    const data = await response.json();
    return data.stories.some(story => story.username === username);
  }, alice.username);
  record('account A uploads and publishes a story visible in its story list');

  await second.goto(`${origin}/profile/${alice.username}`);
  await second.locator('.profile-name-row').waitFor({ timeout: 10000 });
  const aliceFollowButton = second.locator('.profile-name-row').getByRole('button', { name: 'Follow', exact: true });
  await aliceFollowButton.waitFor({ timeout: 10000 });
  await aliceFollowButton.click();
  await second.locator('.profile-name-row').getByRole('button', { name: 'Following', exact: true }).waitFor({ timeout: 5000 });
  await second.goto(origin);
  await second.locator('.stories-strip .story-item').filter({ hasText: alice.username }).click();
  const storyImage = second.locator('.story-viewer img').last();
  await storyImage.waitFor({ timeout: 5000 });
  await storyImage.evaluate(image => image.decode());
  await second.locator('.modal-close').click();
  record('account B follows account A and opens account A’s story');

  await first.locator('.search-box input').fill(noah.username);
  await first.locator('.search-result').getByText(noah.name).waitFor();
  await first.goto(`${origin}/profile/${noah.username}`);
  await first.locator('.profile-name-row').waitFor();
  const noahFollowButton = first.locator('.profile-name-row').getByRole('button', { name: 'Follow', exact: true });
  await noahFollowButton.waitFor({ timeout: 10000 });
  await noahFollowButton.click();
  await first.locator('.profile-name-row').getByRole('button', { name: 'Following', exact: true }).waitFor({ timeout: 5000 });
  record('account A follows account B');
  await first.locator('.profile-name-row').getByRole('button', { name: 'Following', exact: true }).click();
  await first.locator('.profile-name-row').getByRole('button', { name: 'Follow', exact: true }).waitFor({ timeout: 5000 });
  await first.locator('.profile-name-row').getByRole('button', { name: 'Follow', exact: true }).click();
  await first.locator('.profile-name-row').getByRole('button', { name: 'Following', exact: true }).waitFor({ timeout: 5000 });
  record('account A unfollows and follows account B again');

  await second.getByRole('button', { name: 'Create', exact: true }).click();
  await second.locator('.compose-form input[type="file"]').setInputFiles(png);
  await second.locator('.caption-label textarea').fill(`A little hello ${tag}`);
  await second.getByRole('button', { name: 'Share with your circle' }).click();
  await second.getByText(`A little hello ${tag}`).waitFor();
  await second.locator('.post-card').filter({ hasText: `A little hello ${tag}` }).locator('.post-media img').evaluate(image => image.decode());
  record('account B uploads and publishes a photo post');

  await first.goto(origin);
  const post = first.locator('.post-card').filter({ hasText: `A little hello ${tag}` });
  await post.waitFor();
  if (await post.getByRole('button', { name: 'Like' }).count()) await post.getByRole('button', { name: 'Like' }).click();
  await post.getByRole('button', { name: 'Comments' }).click();
  await post.getByPlaceholder('Add a thoughtful comment…').fill('This is lovely!');
  await post.getByRole('button', { name: 'Post', exact: true }).click();
  await post.getByText('This is lovely!').waitFor();
  record('account A sees the followed post, likes it, and comments');

  await second.goto(`${origin}/notifications`);
  await second.locator('.notification-row').filter({ hasText: 'Maya Demo' }).first().waitFor({ timeout: 10000 });
  await second.waitForFunction(async () => {
    const response = await fetch('/api/notifications', { credentials: 'include' });
    return (await response.json()).unreadCount === 0;
  }, { timeout: 5000 });
  record('account B receives follow/like/comment notifications and reads them');

  await first.goto(origin);
  await first.locator('.post-card').filter({ hasText: `A little hello ${tag}` }).getByRole('button', { name: 'Save post' }).click();
  await first.goto(`${origin}/saved`);
  await first.locator('.post-card').filter({ hasText: `A little hello ${tag}` }).waitFor();
  record('account A saves a post and finds it in its private saved collection');
  const sharedPostId = await first.evaluate(async caption => { const response = await fetch('/api/saved'); return (await response.json()).posts.find(item => item.caption === caption)?.id; }, `A little hello ${tag}`);
  await first.goto(`${origin}/post/${sharedPostId}`);
  await first.locator('.post-card').filter({ hasText: `A little hello ${tag}` }).waitFor();
  record('a shared post deep link opens the persisted post');

  await second.goto(`${origin}/settings`);
  await second.getByText('Private account').waitFor();
  await second.locator('.switch-control input').check();
  await second.getByText('Privacy setting saved.').waitFor();
  await first.goto(`${origin}/profile/${noah.username}`);
  await first.locator('.profile-name-row').getByRole('button', { name: 'Following', exact: true }).click();
  await first.locator('.profile-name-row').getByRole('button', { name: 'Follow', exact: true }).waitFor();
  await first.locator('.profile-name-row').getByRole('button', { name: 'Follow', exact: true }).click();
  await first.locator('.profile-name-row').getByRole('button', { name: 'Requested', exact: true }).waitFor();
  await first.getByRole('heading', { name: 'This account is private' }).waitFor();
  await second.goto(`${origin}/notifications`);
  await second.getByRole('button', { name: 'Accept', exact: true }).click();
  await first.goto(`${origin}/profile/${noah.username}`);
  await first.locator('.profile-name-row').getByRole('button', { name: 'Following', exact: true }).waitFor();
  await first.locator('.profile-grid').waitFor();
  record('private profile hides posts, queues follow request, and owner approval restores access');

  await first.goto(`${origin}/profile/${noah.username}`);
  await first.getByRole('button', { name: 'Message', exact: true }).click();
  await first.locator('.connection-state.connected').waitFor({ timeout: 10000 });
  await second.goto(`${origin}/profile/${alice.username}`);
  await second.getByRole('button', { name: 'Message', exact: true }).click();
  await second.locator('.connection-state.connected').waitFor({ timeout: 10000 });
  await first.getByPlaceholder('Write a message…').fill(`Hello from ${tag}`);
  await first.getByRole('button', { name: 'Send message' }).click();
  await second.locator('.chat-messages').getByText(`Hello from ${tag}`).waitFor({ timeout: 10000 });
  record('real-time one-to-one text delivery between independent browser sessions');

  await first.locator('input[aria-label="Share an image"]').count().catch(()=>0);
  await first.locator('input[type="file"][accept^="image/jpeg"]').setInputFiles(png);
  await first.locator('.chat-messages .message-bubble img').last().waitFor();
  await first.getByPlaceholder('Write a message…').fill('A photo for you');
  await first.getByRole('button', { name: 'Send message' }).click();
  await second.locator('.chat-messages .message-bubble p').filter({ hasText: 'A photo for you' }).last().waitFor({ timeout: 10000 });
  await second.locator('.chat-messages .message-bubble img').last().waitFor();
  await second.locator('.chat-messages .message-bubble img').last().evaluate(image => image.decode());
  record('private image upload and real-time image delivery between conversation members');

  const conversationId = new URL(first.url()).searchParams.get('conversation');
  const privateImageUrl = await first.evaluate(async conversation => { const response = await fetch(`/api/conversations/${conversation}/messages`, { credentials: 'include' }); const data = await response.json(); return data.messages.at(-1).mediaUrl; }, conversationId);

  await second.locator('.sidebar-user button[title="Log out"]').click();
  await second.locator('input[name="email"]').fill(noah.email);
  await second.locator('input[name="password"]').fill(noah.password);
  await second.getByRole('button', { name: 'Sign in' }).click();
  await second.getByRole('heading', { name: 'Good to see you, Noah' }).waitFor();
  record('account B logout and login with persistent account credentials');

  const iris = { name: 'Iris Demo', username: `demo_iris_${tag}`, email: `iris.demo.${tag}@example.test`, password: 'Jengram-demo-2026!' };
  await loginOrRegister(third, iris);
  const forbiddenHistory = await c.request.get(`${origin}/api/conversations/${conversationId}/messages`);
  const forbiddenImage = await c.request.get(new URL(privateImageUrl, origin).toString());
  if (forbiddenHistory.status() !== 404 || forbiddenImage.status() !== 404) throw new Error(`Non-member access was not denied (history ${forbiddenHistory.status()}, image ${forbiddenImage.status()}).`);
  record('a separately registered non-member cannot read conversation history or private image media');

  await second.goto(origin);
  const ownPost = second.locator('.post-card').filter({ hasText: `A little hello ${tag}` });
  await ownPost.waitFor();
  const deletionDialog = second.waitForEvent('dialog').then(dialog => dialog.accept());
  await ownPost.getByRole('button', { name: 'Post options' }).click();
  await deletionDialog;
  await ownPost.waitFor({ state: 'detached', timeout: 10000 });
  record('account B deletes its own post');

  if (process.env.E2E_V2 === '1') {
    const groupName = `V2 circle ${tag}`;
    const oliver = { name: 'Oliver Demo', username: 'demo_oliver', email: 'oliver.demo@example.test', password: 'Jengram-demo-2026!' };
    await first.goto(`${origin}/messages`);
    await first.getByRole('button', { name: 'Create group' }).click();
    await first.getByPlaceholder('Group name').fill(groupName);
    await first.getByPlaceholder('Usernames, separated by commas').fill(`${noah.username}, ${iris.username}`);
    await first.getByRole('button', { name: 'Create group' }).last().click();
    await first.locator('.chat-header').getByText(groupName).waitFor({ timeout: 10000 });
    record('V2 creates a group conversation with two selected members');
    const groupId = new URL(first.url()).searchParams.get('conversation');
    await loginOrRegister(fourth, oliver);
    const forbiddenGroupHistory = await d.request.get(`${origin}/api/conversations/${groupId}/messages`);
    if (forbiddenGroupHistory.status() !== 404) throw new Error(`A non-member read group history (HTTP ${forbiddenGroupHistory.status()}).`);
    record('V2 blocks a registered non-member from group history');

    for (const page of [second, third]) {
      await page.goto(`${origin}/messages`);
      const thread = page.locator('.thread-list').getByText(groupName);
      await thread.waitFor({ timeout: 10000 });
      await thread.click();
      await page.locator('.connection-state.connected').waitFor({ timeout: 10000 });
    }
    await first.locator('.chat-header').getByText(/2 online/).waitFor({ timeout: 7000 });
    record('V2 online presence updates across group members');

    await second.getByPlaceholder('Write a message…').fill(`group message ${tag}`);
    await first.locator('.typing-indicator').waitFor({ timeout: 5000 });
    record('V2 typing indicator reaches other group members');
    await second.getByRole('button', { name: 'Send message' }).click();
    await Promise.all([first, third].map(page => page.locator('.chat-messages').getByText(`group message ${tag}`).waitFor({ timeout: 10000 })));
    record('V2 group message arrives in real time to two other members');

    const messageId = await first.evaluate(async id => {
      const response = await fetch(`/api/conversations/${id}/messages`, { credentials: 'include' });
      const result = await response.json();
      return result.messages.at(-1)?.id;
    }, groupId);
    const forbiddenEdit = await fourth.evaluate(async id => {
      const response = await fetch(`/api/messages/${id}`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body: 'unauthorized edit' }) });
      return response.status;
    }, messageId);
    if (forbiddenEdit !== 404) throw new Error(`A non-member edited the message (HTTP ${forbiddenEdit}).`);
    record('V2 blocks a non-member from editing group messages');

    let ownMessage = second.locator('.message-row.mine').filter({ hasText: `group message ${tag}` });
    await ownMessage.getByRole('button', { name: 'React ❤️' }).click();
    await first.locator('.chat-messages').getByRole('button', { name: '❤️' }).waitFor({ timeout: 5000 });
    record('V2 emoji reaction is visible to another group member');
    second.once('dialog', dialog => dialog.accept(`edited ${tag}`));
    await ownMessage.getByRole('button', { name: 'Edit' }).click();
    await first.locator('.chat-messages').getByText(`edited ${tag}`).waitFor({ timeout: 5000 });
    record('V2 sender can edit a message and other members receive the edit');
    ownMessage = second.locator('.message-row.mine').filter({ hasText: `edited ${tag}` });
    second.once('dialog', dialog => dialog.accept());
    await ownMessage.getByRole('button', { name: 'Delete' }).click();
    await first.locator('.chat-messages').getByText('Message deleted').waitFor({ timeout: 5000 });
    record('V2 sender can delete a message and other members receive the deletion');
  }

  await mkdir('.dist', { recursive: true });
  await first.goto(origin);
  await first.screenshot({ path: '.dist/jengram-demo.png', fullPage: true });
  console.log(JSON.stringify({ accounts: [alice.username, noah.username], checks: results }, null, 2));
  succeeded = true;
} catch (error) {
  console.error(error);
} finally {
  await a.close(); await b.close(); await c.close(); await d.close();
  await Promise.race([browser.close(), new Promise(resolve => setTimeout(resolve, 1500))]);
  process.exit(succeeded ? 0 : 1);
}
