import {
  getCurrentUserId, listRegisteredUsers, RegisteredUser, searchOtherRegisteredUsers,
  subscribeToAccounts,
} from "./user-accounts";

export type SocialUser = {
  id: string;
  name: string;
  username: string;
  email: string;
  phone: string;
  avatar: string;
  online: boolean;
  mutualGroups: number;
};

export type ChatRequestStatus = "pending" | "accepted" | "declined" | "cancelled";

export type ChatRequest = {
  id: string;
  senderId: string;
  receiverId: string;
  status: ChatRequestStatus;
  createdAt: string;
  updatedAt: string;
};

/** @deprecated Use getCurrentUserId() — kept for older imports. */
export const CURRENT_USER_ID = "me";

const STORAGE_KEY = "chatx-social-v2";
const CHANGE_EVENT = "chatx-social-change";

type SocialState = { requests: ChatRequest[] };

function toSocialUser(user: RegisteredUser): SocialUser {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    phone: "",
    avatar: user.avatar,
    online: true,
    mutualGroups: 0,
  };
}

function emptyState(): SocialState {
  return { requests: [] };
}

function readState(): SocialState {
  if (typeof window === "undefined") return emptyState();
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored) as Partial<SocialState>;
      return { requests: Array.isArray(parsed.requests) ? parsed.requests : [] };
    }
  } catch {
    // Reset malformed local data.
  }
  const initial = emptyState();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
  return initial;
}

function writeState(state: SocialState) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function currentUserId() {
  return getCurrentUserId();
}

/** Real registered users only (excludes the logged-in account). */
export function listDirectoryUsers() {
  const currentId = currentUserId();
  return listRegisteredUsers()
    .filter((user) => user.id !== currentId)
    .map(toSocialUser);
}

/** @deprecated Fake directory removed — alias for real users. */
export const directoryUsers: SocialUser[] = [];

export function searchDirectoryUsers(query: string) {
  return searchOtherRegisteredUsers(query).map(toSocialUser);
}

export function listChatRequests() {
  const me = currentUserId();
  if (!me) return [];
  return readState().requests.filter((request) =>
    request.senderId === me || request.receiverId === me
  );
}

export function requestForUser(userId: string) {
  const me = currentUserId();
  if (!me) return undefined;
  return readState().requests.find((request) =>
    ((request.senderId === me && request.receiverId === userId) ||
      (request.senderId === userId && request.receiverId === me)) &&
    request.status !== "cancelled"
  );
}

export function sendChatRequest(receiverId: string) {
  const me = currentUserId();
  if (!me) throw new Error("You must be logged in to send a request.");
  if (receiverId === me) throw new Error("You cannot send a request to yourself.");

  const exists = listRegisteredUsers().some((user) => user.id === receiverId);
  if (!exists) throw new Error("That user is not registered.");

  const state = readState();
  const existing = state.requests.find((request) =>
    request.senderId === me && request.receiverId === receiverId && request.status === "pending"
  );
  if (existing) return existing;

  const now = new Date().toISOString();
  const request: ChatRequest = {
    id: `request-${Date.now()}`,
    senderId: me,
    receiverId,
    status: "pending",
    createdAt: now,
    updatedAt: now,
  };
  writeState({ requests: [request, ...state.requests] });
  return request;
}

export function respondToChatRequest(requestId: string, response: "accepted" | "declined") {
  const me = currentUserId();
  const state = readState();
  const target = state.requests.find((request) => request.id === requestId);
  if (!target || target.receiverId !== me) return undefined;

  const now = new Date().toISOString();
  const requests = state.requests.map((request) =>
    request.id === requestId ? { ...request, status: response, updatedAt: now } : request
  );
  writeState({ requests });
  return requests.find((request) => request.id === requestId);
}

export function cancelChatRequest(requestId: string) {
  const me = currentUserId();
  const state = readState();
  const now = new Date().toISOString();
  writeState({
    requests: state.requests.map((request) =>
      request.id === requestId && request.senderId === me
        ? { ...request, status: "cancelled", updatedAt: now }
        : request
    ),
  });
}

export function userById(userId: string) {
  const user = listRegisteredUsers().find((item) => item.id === userId);
  return user ? toSocialUser(user) : undefined;
}

export function subscribeToSocialStore(listener: () => void) {
  const stopSocial = () => {
    window.removeEventListener(CHANGE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
  window.addEventListener(CHANGE_EVENT, listener);
  window.addEventListener("storage", listener);
  const stopAccounts = subscribeToAccounts(listener);
  return () => {
    stopSocial();
    stopAccounts();
  };
}
