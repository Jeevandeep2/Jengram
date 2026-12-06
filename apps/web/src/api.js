const API_ORIGIN = import.meta.env.VITE_API_ORIGIN || '';

export async function api(path, options = {}) {
  const response = await fetch(`${API_ORIGIN}/api${path}`, {
    credentials: 'include',
    ...options,
    headers: { ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    body: options.body && typeof options.body !== 'string' && !(options.body instanceof FormData) ? JSON.stringify(options.body) : options.body,
  });
  const data = response.status === 204 ? null : await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data;
}

export async function uploadFile(file, purpose) {
  const { uploadUrl, key, mediaUrl, mode, requiredHeaders } = await api('/uploads/presign', { method: 'POST', body: { purpose, contentType: file.type, size: file.size } });
  const target = uploadUrl.startsWith('/') && API_ORIGIN ? new URL(uploadUrl, API_ORIGIN) : uploadUrl;
  const uploaded = await fetch(target, { method: 'PUT', credentials: 'include', headers: requiredHeaders, body: file });
  if (!uploaded.ok) throw new Error('Upload failed. Please try again.');
  return { key, mediaUrl };
}

export const realtimeMode = import.meta.env.VITE_REALTIME_MODE === 'poll' ? 'poll' : 'socket';

function createPoller(fetchEvents, intervalMs) {
  let timer;
  let stopped = false;
  const poller = { onopen: null, onclose: null, onerror: null, onmessage: null, close() { stopped = true; clearTimeout(timer); } };
  const tick = async () => {
    if (stopped || document.visibilityState === 'hidden') { if (!stopped) timer = setTimeout(tick, intervalMs); return; }
    try {
      const events = await fetchEvents();
      if (stopped) return;
      poller.onopen?.();
      for (const event of events) poller.onmessage?.({ data: JSON.stringify(event) });
    } catch { if (!stopped) poller.onerror?.(); }
    if (!stopped) timer = setTimeout(tick, intervalMs);
  };
  tick();
  return poller;
}

export function pollConversation(conversationId, intervalMs = 3000) {
  let seen = null;
  return createPoller(async () => {
    const { messages } = await api(`/conversations/${conversationId}/messages`);
    if (!seen) { seen = new Set(messages.map(message => message.id)); return []; }
    const fresh = messages.filter(message => !seen.has(message.id));
    for (const message of fresh) seen.add(message.id);
    return fresh.map(message => ({ type: 'message.new', conversationId, message }));
  }, intervalMs);
}

export function pollNotifications(intervalMs = 15000) {
  let last = null;
  return createPoller(async () => {
    const { unreadCount } = await api('/notifications');
    const added = last === null ? 0 : Math.max(0, unreadCount - last);
    last = unreadCount;
    return Array.from({ length: added }, () => ({ type: 'notification.new' }));
  }, intervalMs);
}

export function realtimeUrl() {
  const base = import.meta.env.VITE_API_ORIGIN ? new URL(import.meta.env.VITE_API_ORIGIN) : new URL(window.location.href);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = '/api/realtime'; base.search = ''; base.hash = '';
  return base.toString();
}
