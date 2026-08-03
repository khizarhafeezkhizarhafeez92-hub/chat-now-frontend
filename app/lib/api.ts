export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8000";

const ACCESS_KEY = "chatx-access-token";
const REFRESH_KEY = "chatx-refresh-token";

export type BackendUser = {
  id: string;
  email: string;
  username: string;
  display_name: string;
  bio?: string | null;
  avatar_url?: string | null;
  status: string;
  is_verified: boolean;
  created_at: string;
};

export type BackendChat = {
  id: string;
  name?: string | null;
  is_group: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
};

export type BackendMessage = {
  id: string;
  chat_id: string;
  sender_id: string;
  content?: string | null;
  message_type: string;
  file_url?: string | null;
  reply_to_id?: string | null;
  forwarded_from_id?: string | null;
  is_deleted: boolean;
  delivered_at?: string | null;
  seen_at?: string | null;
  status?: "sent" | "delivered" | "seen" | string;
  created_at: string;
  updated_at: string;
};

export type DirectConversation = {
  chat_id: string;
  peer: {
    id: string;
    username: string;
    display_name: string;
    avatar_url?: string | null;
    status: string;
  };
  last_message?: string | null;
  last_message_at?: string | null;
  unread_count: number;
  updated_at: string;
};

export type BackendCall = {
  id: string;
  caller_id: string;
  callee_id: string;
  call_type: string;
  status: string;
  started_at: string;
  ended_at?: string | null;
};

type TokenPair = { access_token: string; refresh_token: string; token_type: string };

function accessToken() {
  return typeof window === "undefined" ? null : localStorage.getItem(ACCESS_KEY);
}

function refreshToken() {
  return typeof window === "undefined" ? null : localStorage.getItem(REFRESH_KEY);
}

function saveTokens(tokens: TokenPair) {
  localStorage.setItem(ACCESS_KEY, tokens.access_token);
  localStorage.setItem(REFRESH_KEY, tokens.refresh_token);
}

export function clearTokens() {
  localStorage.removeItem(ACCESS_KEY);
  localStorage.removeItem(REFRESH_KEY);
}

export function getAccessToken(): string | null {
  return accessToken();
}

export function hasBackendSession() {
  return Boolean(accessToken() && refreshToken());
}

async function responseError(response: Response) {
  try {
    const payload = await response.json() as {
      detail?: string | Array<{ msg?: string; loc?: Array<string | number> }>;
      error?: string;
    };
    if (typeof payload.detail === "string") {
      if (/not authenticated|could not validate credentials|invalid token/i.test(payload.detail)) {
        return "Session expired. Please sign in again.";
      }
      return payload.detail;
    }
    if (Array.isArray(payload.detail)) {
      return payload.detail.map((item) => {
        const field = item.loc?.filter((part) => part !== "body" && part !== "query").join(".") || "";
        const msg = item.msg || "Invalid request";
        if (/field required/i.test(msg) && field === "q") return "Could not load users. Refresh the page.";
        if (/string should have at least 1 character/i.test(msg) && field === "q") {
          return "Could not load users. Refresh the page.";
        }
        return field ? `${msg} (${field})` : msg;
      }).filter(Boolean).join(", ");
    }
    if (response.status === 401) return "Session expired. Please sign in again.";
    return payload.error ?? genericStatusError(response.status);
  } catch {
    if (response.status === 401) return "Session expired. Please sign in again.";
    return genericStatusError(response.status);
  }
}

/** FastAPI returns a bare "Internal Server Error" body on a 500, so the status
 *  code is all we have to go on. "Request failed (500)" told users nothing. */
function genericStatusError(status: number) {
  if (status >= 500) {
    return "The server ran into a problem. It may be unable to reach its database — check the backend logs, then try again.";
  }
  if (status === 404) return "Not found.";
  if (status === 429) return "Too many attempts. Please wait a moment and try again.";
  return `Request failed (${status})`;
}

function friendlyNetworkError(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(error.message)) {
    return "Cannot reach the server. Start the backend on http://127.0.0.1:8000, then tap Retry.";
  }
  return error.message || fallback;
}

let refreshInFlight: Promise<boolean> | null = null;

async function refreshAccessToken() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const token = refreshToken();
    if (!token) return false;
    let response: Response;
    try {
      response = await fetch(`${API_URL}/api/v1/auth/refresh-token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
    } catch {
      // The server is unreachable. Keep the refresh token so the session
      // survives the outage and can be renewed once the backend is back.
      return false;
    }
    if (!response.ok) {
      // Only a rejected refresh token means the session is really over.
      if (response.status >= 400 && response.status < 500) clearTokens();
      return false;
    }
    saveTokens(await response.json() as TokenPair);
    return true;
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

/** Seconds left on a JWT, or null when the token carries no readable `exp`. */
function secondsUntilExpiry(token: string): number | null {
  try {
    const body = token.split(".")[1];
    if (!body) return null;
    const json = atob(body.replace(/-/g, "+").replace(/_/g, "/"));
    const claims = JSON.parse(json) as { exp?: number };
    if (typeof claims.exp !== "number") return null;
    return claims.exp - Date.now() / 1000;
  } catch {
    return null;
  }
}

/**
 * Access token guaranteed to still be valid for a while, renewing it first when
 * it is close to expiry. The Socket.IO handshake has no retry of its own — an
 * expired token there is rejected outright and realtime dies — so every connect
 * attempt goes through this instead of reading localStorage directly.
 */
export async function freshAccessToken(): Promise<string | null> {
  const token = accessToken();
  if (!token) return null;
  const remaining = secondsUntilExpiry(token);
  if (remaining !== null && remaining > 60) return token;
  return (await refreshAccessToken()) ? accessToken() : token;
}

/** Force a renewal after the realtime server rejects the current token. */
export async function renewAccessToken(): Promise<string | null> {
  return (await refreshAccessToken()) ? accessToken() : null;
}

export async function apiFetch<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers);
  const token = accessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { ...init, headers });
  } catch (error) {
    throw new Error(friendlyNetworkError(error, "Cannot reach the server."));
  }
  if (response.status === 401 && retry && await refreshAccessToken()) {
    return apiFetch<T>(path, init, false);
  }
  if (!response.ok) throw new Error(await responseError(response));
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export async function loginBackend(email: string, password: string): Promise<BackendUser> {
  clearTokens();
  const identifier = email.trim().toLowerCase();

  let loginResponse: Response;
  try {
    loginResponse = await fetch(`${API_URL}/api/v1/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: identifier, password }),
    });
  } catch (error) {
    throw new Error(friendlyNetworkError(error, "Cannot reach the server."));
  }

  if (loginResponse.ok) {
    saveTokens(await loginResponse.json() as TokenPair);
    return getCurrentUser();
  }

  // A failed sign-in is a failed sign-in. This used to fall through to
  // /auth/sync-password — an unauthenticated endpoint that overwrites the
  // account's password and returns tokens — so any wrong password silently took
  // the account over. It also auto-registered on an unknown email, turning a
  // typo into a brand new account instead of an error.
  throw new Error(await responseError(loginResponse));
}

export async function logoutBackend() {
  const token = refreshToken();
  clearTokens();
  if (!token) return;
  try {
    await fetch(`${API_URL}/api/v1/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: token }),
    });
  } catch {
    // Already logged out locally.
  }
}

export const getCurrentUser = () => apiFetch<BackendUser>("/api/v1/users/me");

export const updateCurrentUser = (input: { username?: string; display_name?: string; bio?: string }) =>
  apiFetch<BackendUser>("/api/v1/users/me", { method: "PATCH", body: JSON.stringify(input) });

export async function uploadBackendFile(file: File, category: "image" | "video" | "audio" | "document") {
  const body = new FormData();
  body.append("file", file);
  return apiFetch<{ id:string; url:string; original_name:string; media_type:string; category:string; size:number }>(
    `/api/v1/uploads/${category}`,
    { method: "POST", body },
  );
}

export const updateAvatar = (avatar_url: string) =>
  apiFetch<BackendUser>("/api/v1/users/avatar", { method: "PATCH", body: JSON.stringify({ avatar_url }) });

export const forgotPassword = (email: string) =>
  apiFetch<Record<string, unknown>>("/api/v1/auth/forgot-password", { method: "POST", body: JSON.stringify({ email }) });

// Password reset runs through this app's own route, which emails the code and holds
// the backend's reset token until the code is verified.
const RESET_API_URL = process.env.NEXT_PUBLIC_RESET_API_URL ?? "";

async function resetCodeRequest<T>(body: Record<string, string>): Promise<T> {
  const response = await fetch(`${RESET_API_URL}/api/v1/auth/reset-code`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({})) as { error?: string };
  if (!response.ok) throw new Error(payload.error ?? "Password reset failed.");
  return payload as T;
}

export const sendResetCode = (email: string) =>
  resetCodeRequest<{ message: string; dev_code?: string; delivery?: string }>({ action: "send", email });

export const verifyResetCode = (email: string, code: string) =>
  resetCodeRequest<{ reset_token: string }>({ action: "verify", email, code });

export const resetPasswordWithToken = (token: string, newPassword: string) =>
  apiFetch<Record<string, unknown>>("/api/v1/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ token, new_password: newPassword }),
  });

export const listBackendChats = () => apiFetch<BackendChat[]>("/api/v1/chats");
export const listDirectConversations = () =>
  apiFetch<DirectConversation[]>("/api/v1/chats/conversations");
export const openDirectChat = (userId: string) =>
  apiFetch<BackendChat>("/api/v1/chats/direct", {
    method: "POST",
    body: JSON.stringify({ user_id: userId }),
  });
export const listBackendMessages = (chatId: string, offset = 0, limit = 100) =>
  apiFetch<BackendMessage[]>(`/api/v1/chats/${chatId}/messages?offset=${offset}&limit=${limit}`);
export const deleteBackendChat = (chatId: string) =>
  apiFetch<void>(`/api/v1/chats/${chatId}`, { method: "DELETE" });
export const sendBackendMessage = (chatId: string, input: { content?: string; message_type?: string; file_url?: string }) =>
  apiFetch<BackendMessage>(`/api/v1/chats/${chatId}/messages`, { method: "POST", body: JSON.stringify(input) });
export const markMessagesDelivered = (chatId: string, messageIds: string[] = []) =>
  apiFetch<{ updated: number }>(`/api/v1/chats/${chatId}/delivered`, {
    method: "POST",
    body: JSON.stringify({ message_ids: messageIds, chat_id: chatId }),
  });
export const markMessagesSeen = (chatId: string, messageIds: string[] = []) =>
  apiFetch<{ updated: number }>(`/api/v1/chats/${chatId}/seen`, {
    method: "POST",
    body: JSON.stringify({ message_ids: messageIds, chat_id: chatId }),
  });
export const addBackendReaction = (messageId: string, emoji: string) =>
  apiFetch<Record<string, unknown>>(`/api/v1/messages/${messageId}/reaction`, { method: "POST", body: JSON.stringify({ emoji }) });
export const listBackendCalls = () => apiFetch<BackendCall[]>("/api/v1/calls/history");
export const startBackendCall = (calleeId: string) =>
  apiFetch<BackendCall>("/api/v1/calls/start", { method: "POST", body: JSON.stringify({ callee_id:calleeId, call_type:"audio" }) });
export const endBackendCall = (callId: string) =>
  apiFetch<BackendCall>("/api/v1/calls/end", { method: "POST", body: JSON.stringify({ call_id:callId }) });
export const updateBackendTheme = (theme: "light" | "dark") =>
  apiFetch<Record<string, unknown>>("/api/v1/settings", { method: "PATCH", body: JSON.stringify({ theme }) });

export type SearchUserResult = {
  id: string;
  username: string;
  display_name: string;
  email?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  status: string;
  relationship_status: "none" | "pending_outgoing" | "pending_incoming" | "friends" | string;
  request_id?: string | null;
  mutual_friends?: number;
};

export type FriendRequestResult = {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: "pending" | "accepted" | "rejected" | string;
  created_at: string;
  updated_at: string;
  sender?: {
    id: string;
    username: string;
    display_name: string;
    avatar_url?: string | null;
    status: string;
  } | null;
  receiver?: {
    id: string;
    username: string;
    display_name: string;
    avatar_url?: string | null;
    status: string;
  } | null;
  chat_id?: string | null;
};

export const searchBackendUsers = async (q = "", limit = 50) => {
  const clean = q.trim();
  // The backend rejects limit > 200 with a 422.
  const params = new URLSearchParams({ limit: String(Math.min(200, Math.max(1, limit))) });

  // `q` is optional: omitting it returns every active user except yourself. Sending
  // a blank `q` is treated the same way, so one request covers both search and
  // directory browsing.
  if (clean) params.set("q", clean);
  return apiFetch<SearchUserResult[]>(`/api/v1/users/search?${params.toString()}`);
};

export const listFriendRequests = () =>
  apiFetch<FriendRequestResult[]>("/api/v1/friend-requests");

export const sendFriendRequest = (receiverId: string) =>
  apiFetch<FriendRequestResult>("/api/v1/friend-requests", {
    method: "POST",
    body: JSON.stringify({ receiver_id: receiverId }),
  });

export const acceptFriendRequest = (requestId: string) =>
  apiFetch<FriendRequestResult>(`/api/v1/friend-requests/${requestId}/accept`, { method: "PATCH" });

export const rejectFriendRequest = (requestId: string) =>
  apiFetch<FriendRequestResult>(`/api/v1/friend-requests/${requestId}/reject`, { method: "PATCH" });

export const cancelFriendRequest = (requestId: string) =>
  apiFetch<void>(`/api/v1/friend-requests/${requestId}`, { method: "DELETE" });

export const createBackendChat = (memberIds: string[], name?: string) =>
  apiFetch<BackendChat>("/api/v1/chats", {
    method: "POST",
    body: JSON.stringify({ member_ids: memberIds, name, is_group: false }),
  });

export async function registerBackend(input: {
  email: string;
  username: string;
  display_name: string;
  password: string;
}): Promise<BackendUser> {
  clearTokens();
  try {
    const response = await fetch(`${API_URL}/api/v1/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...input,
        email: input.email.trim().toLowerCase(),
      }),
    });
    if (!response.ok) throw new Error(await responseError(response));
    const payload = await response.json() as {
      access_token?: string;
      refresh_token?: string;
      token_type?: string;
      user?: BackendUser;
    };
    if (payload.access_token && payload.refresh_token) {
      saveTokens({
        access_token: payload.access_token,
        refresh_token: payload.refresh_token,
        token_type: payload.token_type ?? "bearer",
      });
      if (payload.user) return payload.user;
      return getCurrentUser();
    }
    return loginBackend(input.email, input.password);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/failed to fetch|networkerror|load failed|fetch failed|cannot reach/i.test(message) || error instanceof TypeError) {
      // A fake local account used to be invented here and treated as success.
      // The user was let into the app with no tokens and no server record, so
      // every request then failed and nothing they did was ever saved.
      throw new Error("Cannot reach the server. Start the backend on " + API_URL + ", then try again.");
    }
    throw error;
  }
}