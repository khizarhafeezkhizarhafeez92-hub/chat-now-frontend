"use client";

import { io, Socket } from "socket.io-client";
import { API_URL, freshAccessToken, renewAccessToken } from "./api";

const ACCESS_KEY = "chatx-access-token";

type PresencePayload = { user_id: string; status: string };
type PresenceSnapshot = { online_user_ids: string[] };

type FriendRequestPayload = {
  id: string;
  sender_id: string;
  receiver_id: string;
  status: string;
  created_at: string;
  updated_at: string;
  chat_id?: string | null;
  peer_for_sender?: {
    id: string;
    username: string;
    display_name: string;
    avatar_url?: string | null;
    status: string;
  } | null;
  peer_for_receiver?: {
    id: string;
    username: string;
    display_name: string;
    avatar_url?: string | null;
    status: string;
  } | null;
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
};

export type SocketMessagePayload = {
  id: string;
  chat_id: string;
  sender_id: string;
  content?: string | null;
  message_type: string;
  file_url?: string | null;
  delivered_at?: string | null;
  seen_at?: string | null;
  status?: string;
  created_at: string;
};

type ReceiptPayload = {
  message_ids: string[];
  chat_id: string;
  status: string;
};

type SocketHandlers = {
  onPresenceUpdate?: (payload: PresencePayload) => void;
  onPresenceSnapshot?: (payload: PresenceSnapshot) => void;
  onFriendRequestNew?: (payload: FriendRequestPayload) => void;
  onFriendRequestAccepted?: (payload: FriendRequestPayload) => void;
  onFriendRequestRejected?: (payload: FriendRequestPayload) => void;
  onFriendRequestCancelled?: (payload: FriendRequestPayload) => void;
  onContactAccepted?: (payload: FriendRequestPayload) => void;
  onConversationCreated?: (payload: {
    chat_id: string;
    sender_id: string;
    receiver_id: string;
    peer_for_sender?: FriendRequestPayload["peer_for_sender"];
    peer_for_receiver?: FriendRequestPayload["peer_for_receiver"];
  }) => void;
  onTypingStart?: (payload: { chat_id: string; user_id: string }) => void;
  onTypingStop?: (payload: { chat_id: string; user_id: string }) => void;
  onMessageNew?: (payload: SocketMessagePayload) => void;
  onMessageDelivered?: (payload: ReceiptPayload) => void;
  onMessageSeen?: (payload: ReceiptPayload) => void;
  onProfileUpdated?: (payload: {
    user_id: string;
    display_name: string;
    avatar_url?: string | null;
    username?: string;
  }) => void;
  onCallSignal?: (payload: CallSignalPayload) => void;
};

export type CallSignalPayload = {
  // "accepted" tells the caller the callee picked up, so it can stop the ring
  // timeout while the SDP answer is still being produced. "renegotiate" asks the
  // caller to re-send its offer when the callee accepted before it arrived.
  type: "invite" | "offer" | "answer" | "ice" | "decline" | "end" | "missed" | "busy"
    | "accepted" | "renegotiate";
  call_id: string;
  from_user_id: string;
  to_user_id: string;
  from_name?: string;
  from_avatar?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  call_type?: "audio" | "video";
};

let socket: Socket | null = null;
const onlineIds = new Set<string>();
const listeners = new Set<() => void>();
// Chat rooms are server-side session state, so a reconnect silently drops every
// one of them. Remember what we joined and re-enter them on the new session.
const joinedChats = new Set<string>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 1000;

function notifyLocal() {
  listeners.forEach((listener) => listener());
}

/**
 * Reconnect by hand. Socket.IO gives up permanently when the server *rejects*
 * a handshake (as it does for an expired access token) — `socket.active` goes
 * false and its own retry loop stops — so without this the tab loses realtime
 * for good and stale UI, such as a friend request stuck on "Pending", never
 * corrects itself.
 */
function scheduleReconnect() {
  if (retryTimer || !socket || socket.connected) return;
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, 15000);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (!socket || socket.connected) return;
    void renewAccessToken().finally(() => {
      if (socket && !socket.connected) socket.connect();
    });
  }, delay);
}

function reconnectWhenVisible() {
  if (document.visibilityState === "visible") reconnectNow();
}

function reconnectNow() {
  if (!socket || socket.connected) return;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  retryDelay = 1000;
  socket.connect();
}

export function getOnlineUserIds() {
  return Array.from(onlineIds);
}

export function isUserOnline(userId: string) {
  return Boolean(userId) && onlineIds.has(userId);
}

export function withLiveStatus<T extends { id: string; status?: string }>(user: T): T {
  return {
    ...user,
    status: isUserOnline(user.id) ? "online" : user.status === "online" ? "offline" : (user.status || "offline"),
  };
}

export function subscribePresence(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function connectRealtime(handlers: SocketHandlers = {}) {
  if (typeof window === "undefined") return () => undefined;
  const token = localStorage.getItem(ACCESS_KEY);
  if (!token) return () => undefined;

  if (!socket) {
    socket = io(API_URL, {
      path: "/socket.io",
      transports: ["websocket", "polling"],
      // Resolve the token per attempt, renewing it when it is at or past expiry.
      // A fixed `auth` object keeps presenting the token captured at creation,
      // and the handshake rejects a stale one outright — the server treats that
      // as fatal rather than retryable, so presence never comes back.
      auth: (cb: (data: Record<string, unknown>) => void) => {
        void freshAccessToken()
          .then((fresh) => cb({ token: fresh ?? localStorage.getItem(ACCESS_KEY) ?? "" }))
          .catch(() => cb({ token: localStorage.getItem(ACCESS_KEY) ?? "" }));
      },
      autoConnect: true,
      reconnection: true,
      // Never stop retrying. With a fixed attempt count the client gives up for
      // good if the backend is down at load, and only a page reload revives it.
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 10000,
    });

    socket.on("presence:snapshot", (payload: PresenceSnapshot) => {
      onlineIds.clear();
      payload.online_user_ids.forEach((id) => onlineIds.add(id));
      notifyLocal();
    });

    const applyPresence = (payload: PresencePayload) => {
      if (payload.status === "online") onlineIds.add(payload.user_id);
      else onlineIds.delete(payload.user_id);
      notifyLocal();
    };

    socket.on("presence:update", applyPresence);
    socket.on("user:online", (payload: PresencePayload) => applyPresence({ ...payload, status: "online" }));
    socket.on("user:offline", (payload: PresencePayload) => applyPresence({ ...payload, status: "offline" }));
    socket.on("connect", () => {
      retryDelay = 1000;
      joinedChats.forEach((chatId) => socket?.emit("join_chat", { chat_id: chatId }));
      notifyLocal();
    });
    socket.on("connect_error", () => {
      // `active` stays true for ordinary transport hiccups, which Socket.IO
      // retries on its own. It goes false when the handshake was rejected —
      // that is the case only this fallback can recover from.
      if (!socket?.active) scheduleReconnect();
      notifyLocal();
    });
    socket.on("disconnect", (reason) => {
      // While disconnected we cannot know who is still online. Holding the last
      // ids would leave everyone showing "online" until the socket returns.
      onlineIds.clear();
      notifyLocal();
      // A server-side or manual disconnect also stops the built-in retry loop.
      if (reason === "io server disconnect") scheduleReconnect();
    });

    // Laptop sleep, tab backgrounding and flaky wifi all end with a socket that
    // is quietly dead. Retry immediately whenever the tab becomes usable again.
    window.addEventListener("online", reconnectNow);
    window.addEventListener("focus", reconnectNow);
    document.addEventListener("visibilitychange", reconnectWhenVisible);
  } else if (!socket.connected) {
    reconnectNow();
  }

  attachHandlers(socket, handlers);
  handlers.onPresenceSnapshot?.({ online_user_ids: getOnlineUserIds() });

  return () => {
    detachHandlers(socket, handlers);
  };
}

function attachHandlers(active: Socket | null, handlers: SocketHandlers) {
  if (!active) return;
  if (handlers.onFriendRequestNew) active.on("friend_request:new", handlers.onFriendRequestNew);
  if (handlers.onFriendRequestAccepted) active.on("friend_request:accepted", handlers.onFriendRequestAccepted);
  if (handlers.onFriendRequestRejected) active.on("friend_request:rejected", handlers.onFriendRequestRejected);
  if (handlers.onFriendRequestCancelled) active.on("friend_request:cancelled", handlers.onFriendRequestCancelled);
  if (handlers.onContactAccepted) active.on("contact:accepted", handlers.onContactAccepted);
  if (handlers.onConversationCreated) active.on("conversation:created", handlers.onConversationCreated);
  if (handlers.onTypingStart) active.on("typing:start", handlers.onTypingStart);
  if (handlers.onTypingStop) active.on("typing:stop", handlers.onTypingStop);
  if (handlers.onMessageNew) active.on("message:new", handlers.onMessageNew);
  if (handlers.onMessageDelivered) active.on("message:delivered", handlers.onMessageDelivered);
  if (handlers.onMessageSeen) active.on("message:seen", handlers.onMessageSeen);
  if (handlers.onProfileUpdated) active.on("profile:updated", handlers.onProfileUpdated);
  // The server sends every signal under both names; listening to one is enough
  // and stops each offer/candidate being processed twice.
  if (handlers.onCallSignal) active.on("call_signal", handlers.onCallSignal);
}

function detachHandlers(active: Socket | null, handlers: SocketHandlers) {
  if (!active) return;
  if (handlers.onFriendRequestNew) active.off("friend_request:new", handlers.onFriendRequestNew);
  if (handlers.onFriendRequestAccepted) active.off("friend_request:accepted", handlers.onFriendRequestAccepted);
  if (handlers.onFriendRequestRejected) active.off("friend_request:rejected", handlers.onFriendRequestRejected);
  if (handlers.onFriendRequestCancelled) active.off("friend_request:cancelled", handlers.onFriendRequestCancelled);
  if (handlers.onContactAccepted) active.off("contact:accepted", handlers.onContactAccepted);
  if (handlers.onConversationCreated) active.off("conversation:created", handlers.onConversationCreated);
  if (handlers.onTypingStart) active.off("typing:start", handlers.onTypingStart);
  if (handlers.onTypingStop) active.off("typing:stop", handlers.onTypingStop);
  if (handlers.onMessageNew) active.off("message:new", handlers.onMessageNew);
  if (handlers.onMessageDelivered) active.off("message:delivered", handlers.onMessageDelivered);
  if (handlers.onMessageSeen) active.off("message:seen", handlers.onMessageSeen);
  if (handlers.onProfileUpdated) active.off("profile:updated", handlers.onProfileUpdated);
  if (handlers.onCallSignal) active.off("call_signal", handlers.onCallSignal);
}

export function disconnectRealtime() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (typeof window !== "undefined") {
    window.removeEventListener("online", reconnectNow);
    window.removeEventListener("focus", reconnectNow);
    document.removeEventListener("visibilitychange", reconnectWhenVisible);
  }
  socket?.disconnect();
  socket = null;
  joinedChats.clear();
  onlineIds.clear();
  notifyLocal();
}

export function joinChatRoom(chatId: string) {
  if (!chatId) return;
  joinedChats.add(chatId);
  socket?.emit("join_chat", { chat_id: chatId });
}

export function leaveChatRoom(chatId: string) {
  if (!chatId) return;
  joinedChats.delete(chatId);
  socket?.emit("leave_chat", { chat_id: chatId });
}

export function emitTypingStart(chatId: string) {
  socket?.emit("typing_start", { chat_id: chatId });
}

export function emitTypingStop(chatId: string) {
  socket?.emit("typing_stop", { chat_id: chatId });
}

export function emitProfileUpdate(input: { display_name?: string; avatar_url?: string }) {
  socket?.emit("profile_update", input);
}

export function emitCallSignal(payload: CallSignalPayload) {
  if (!socket?.connected) {
    // Nothing was sent. The caller must surface this rather than ring out —
    // otherwise the callee never sees an invite and the call just times out.
    reconnectNow();
    return false;
  }
  // One emit only. The server relays each signal under both event names, so
  // emitting twice delivered four copies of every offer and ICE candidate.
  socket.emit("call_signal", payload);
  return true;
}

export function getSocket() {
  return socket;
}
