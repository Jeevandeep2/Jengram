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

export function realtimeUrl() {
  const base = import.meta.env.VITE_API_ORIGIN ? new URL(import.meta.env.VITE_API_ORIGIN) : new URL(window.location.href);
  base.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  base.pathname = '/api/realtime'; base.search = ''; base.hash = '';
  return base.toString();
}
