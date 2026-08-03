export type RegisteredUser = {
  id: string;
  name: string;
  email: string;
  username: string;
  password: string;
  avatar: string;
  createdAt: string;
  lastLoginAt: string;
};

const USERS_KEY = "chatx-registered-users-v1";
const SESSION_KEY = "chatx-current-user-id";
const CHANGE_EVENT = "chatx-accounts-change";

function slugify(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "").slice(0, 24) || "user";
}

function avatarFor(name: string) {
  return `https://api.dicebear.com/9.x/initials/svg?seed=${encodeURIComponent(name.trim())}`;
}

function notifyAccountsChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CHANGE_EVENT));
  try {
    const channel = new BroadcastChannel("chatx-accounts");
    channel.postMessage({ type: "accounts-changed" });
    channel.close();
  } catch {
    // BroadcastChannel may be unavailable in some browsers.
  }
}

function readUsers(): RegisteredUser[] {
  if (typeof window === "undefined") return [];
  try {
    const stored = localStorage.getItem(USERS_KEY);
    if (!stored) return [];
    const parsed = JSON.parse(stored) as RegisteredUser[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeUsers(users: RegisteredUser[]) {
  localStorage.setItem(USERS_KEY, JSON.stringify(users));
  notifyAccountsChanged();
}

export function getCurrentUserId() {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(SESSION_KEY);
}

export function getCurrentUser() {
  const id = getCurrentUserId();
  if (!id) return null;
  return readUsers().find((user) => user.id === id) ?? null;
}

export function listRegisteredUsers() {
  return readUsers();
}

export function setCurrentSession(userId: string) {
  localStorage.setItem(SESSION_KEY, userId);
  notifyAccountsChanged();
}

export function clearCurrentSession() {
  localStorage.removeItem(SESSION_KEY);
  notifyAccountsChanged();
}

export function registerLocalUser(input: { name: string; email: string; password: string }) {
  const name = input.name.trim().replace(/\s+/g, " ");
  const email = input.email.trim().toLowerCase();
  const users = readUsers();

  if (users.some((user) => user.email === email)) {
    throw new Error("An account with this email already exists.");
  }

  const now = new Date().toISOString();
  let username = slugify(name);
  const taken = new Set(users.map((user) => user.username));
  if (taken.has(username)) {
    let index = 2;
    while (taken.has(`${username}${index}`)) index += 1;
    username = `${username}${index}`;
  }

  const user: RegisteredUser = {
    id: `u-${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`}`,
    name,
    email,
    username,
    password: input.password,
    avatar: avatarFor(name),
    createdAt: now,
    lastLoginAt: now,
  };

  writeUsers([user, ...users]);
  setCurrentSession(user.id);
  return user;
}

export function loginLocalUser(email: string, password: string) {
  const cleanEmail = email.trim().toLowerCase();
  const users = readUsers();
  const user = users.find((item) => item.email === cleanEmail);
  if (!user) throw new Error("No account found with this email.");
  if (user.password !== password) throw new Error("Incorrect password.");

  const next = users.map((item) =>
    item.id === user.id ? { ...item, lastLoginAt: new Date().toISOString() } : item
  );
  writeUsers(next);
  setCurrentSession(user.id);
  return next.find((item) => item.id === user.id)!;
}

export function updateLocalUser(
  userId: string,
  patch: Partial<Pick<RegisteredUser, "name" | "username" | "avatar" | "password" | "email">>,
) {
  const users = readUsers();
  const next = users.map((user) => (user.id === userId ? { ...user, ...patch } : user));
  writeUsers(next);
  return next.find((user) => user.id === userId) ?? null;
}

export function resetLocalPassword(email: string, password: string) {
  const cleanEmail = email.trim().toLowerCase();
  const user = readUsers().find((item) => item.email === cleanEmail);
  if (!user) throw new Error("No account found with this email.");
  return updateLocalUser(user.id, { password });
}

function normalizeSearchText(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9@.\s]/g, " ")
    .replace(/\s+/g, " ");
}

export function searchOtherRegisteredUsers(query: string) {
  const currentId = getCurrentUserId();
  const clean = normalizeSearchText(query);
  const tokens = clean ? clean.split(" ").filter(Boolean) : [];
  return readUsers()
    .filter((user) => user.id !== currentId)
    .filter((user) => {
      if (!tokens.length) return true;
      const haystack = normalizeSearchText(`${user.name} ${user.username} ${user.email}`);
      // Match if every typed token is found, or the full query is a prefix of the name.
      if (tokens.every((token) => haystack.includes(token))) return true;
      const name = normalizeSearchText(user.name);
      return name.startsWith(clean) || name.split(" ").some((part) => part.startsWith(clean));
    });
}

export function subscribeToAccounts(listener: () => void) {
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel("chatx-accounts");
    channel.onmessage = () => listener();
  } catch {
    channel = null;
  }
  return () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
    channel?.close();
  };
}
