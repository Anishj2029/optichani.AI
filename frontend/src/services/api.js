import { BACKEND_URL } from "../config";

const STORAGE_KEY = "userInfo";
const listeners = new Set();

export function getSession() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null; // not something this app stored
  }
}

export function saveSession(session) {
  if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  else localStorage.removeItem(STORAGE_KEY);
}

// Calls `listener` when the server no longer accepts the login. Returns a function that stops it.
export function onSessionEnded(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Sends a request with the current login (unless `anonymous`) and returns the JSON answer.
// Throws an error with the server's message, and its status code in `status`.
export async function api(path, { method = "GET", body, anonymous = false } = {}) {
  const token = anonymous ? undefined : getSession()?.token;
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers["Content-Type"] = "application/json";

  const res = await fetch(`${BACKEND_URL}${path}`, { method, headers, body: body && JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return data;

  // A late answer to an old login must not end a newer one.
  if (res.status === 401 && token && token === getSession()?.token) listeners.forEach((listener) => listener());
  throw Object.assign(new Error(data.error || data.message || `The server answered ${res.status}`), { status: res.status });
}
