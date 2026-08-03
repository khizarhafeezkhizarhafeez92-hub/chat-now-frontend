"use client";

import { LoaderCircle, Menu, MessageCircle, Radio, Search, Send, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acceptFriendRequest, listFriendRequests, SearchUserResult, searchBackendUsers, sendFriendRequest,
} from "./lib/api";
import { avatarUrlFor } from "./lib/media";
import { connectRealtime, getSocket, isUserOnline, subscribePresence, withLiveStatus } from "./lib/socket";

type OpenChatInput = {
  name: string;
  avatar: string;
  online?: boolean;
  backendId?: string;
  userId?: string;
};

const avatarOf = (user: SearchUserResult) => avatarUrlFor(user);

function buttonLabel(user: SearchUserResult) {
  if (user.relationship_status === "pending_outgoing") return "Request Sent";
  if (user.relationship_status === "pending_incoming") return "Accept";
  if (user.relationship_status === "friends") return "Friends";
  return "Send Request";
}

export default function SearchPage({
  onOpenMenu, onOpenChat, onOpenRequests, onAcceptedFriend,
}: {
  onOpenMenu: () => void;
  onOpenChat: (chat: OpenChatInput) => void;
  onOpenRequests: () => void;
  onAcceptedFriend?: (chat: OpenChatInput) => void;
}) {
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<SearchUserResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [presenceTick, setPresenceTick] = useState(0);
  const [live, setLive] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const results = await searchBackendUsers("", 100);
      setUsers(results.map((user) => withLiveStatus(user)));
    } catch {
      // Keep the page usable; never surface repeating load banners.
      setUsers((current) => current);
    } finally {
      setLoading(false);
    }
  }, []);

  const wasLiveRef = useRef(false);

  useEffect(() => subscribePresence(() => {
    setPresenceTick((value) => value + 1);
    const connected = Boolean(getSocket()?.connected);
    setLive(connected);
    // A load that failed while the server was unreachable leaves the directory
    // empty for good, so refill it the moment the connection comes back.
    if (connected && !wasLiveRef.current) void loadDirectory();
    wasLiveRef.current = connected;
  }), [loadDirectory]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const markFriends = useCallback((peerIds: string[]) => {
    setUsers((current) => current.map((user) => peerIds.includes(user.id)
      ? { ...user, relationship_status: "friends", request_id: null }
      : user));
  }, []);

  useEffect(() => {
    const stop = connectRealtime({
      // The backend fires friend_request:accepted, contact:accepted and
      // conversation:created on every accept. Handling all three means one
      // dropped event cannot leave a row showing the wrong action.
      onFriendRequestAccepted: (payload) => markFriends([payload.sender_id, payload.receiver_id]),
      onContactAccepted: (payload) => markFriends([payload.sender_id, payload.receiver_id]),
      onConversationCreated: (payload) => markFriends([payload.sender_id, payload.receiver_id]),
      onFriendRequestNew: (payload) => {
        setUsers((current) => current.map((user) => {
          if (user.id !== payload.sender_id) return user;
          return { ...user, relationship_status: "pending_incoming", request_id: payload.id };
        }));
      },
      onFriendRequestRejected: (payload) => {
        setUsers((current) => current.map((user) => {
          if (user.id !== payload.sender_id && user.id !== payload.receiver_id) return user;
          return { ...user, relationship_status: "none", request_id: null };
        }));
      },
      onFriendRequestCancelled: (payload) => {
        setUsers((current) => current.map((user) => {
          if (user.request_id !== payload.id && user.id !== payload.sender_id) return user;
          return { ...user, relationship_status: "none", request_id: null };
        }));
      },
    });
    setLive(Boolean(getSocket()?.connected));
    return stop;
  }, [markFriends]);

  // Fallback for when realtime is unavailable: refresh on return to the tab and
  // poll slowly while the socket is down, so a row cannot sit on a stale action.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") void loadDirectory(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const timer = setInterval(() => {
      if (!getSocket()?.connected) void loadDirectory();
    }, 15000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      clearInterval(timer);
    };
  }, [loadDirectory]);

  const sortedUsers = useMemo(() => {
    void presenceTick;
    const clean = query.trim().toLowerCase();
    return users
      .filter((user) => {
        if (!clean) return true;
        const name = (user.display_name || "").toLowerCase();
        const username = (user.username || "").toLowerCase();
        const email = (user.email || "").toLowerCase();
        return name.includes(clean) || username.includes(clean) || email.includes(clean);
      })
      .map((user) => withLiveStatus(user))
      .sort((a, b) => {
        const aOnline = isUserOnline(a.id) || a.status === "online" ? 0 : 1;
        const bOnline = isUserOnline(b.id) || b.status === "online" ? 0 : 1;
        if (aOnline !== bOnline) return aOnline - bOnline;
        return (a.display_name || "").localeCompare(b.display_name || "");
      });
  }, [users, query, presenceTick]);

  /** Look up this user's live incoming request id when the cached row lacks one. */
  async function incomingRequestIdFor(userId: string) {
    const rows = await listFriendRequests();
    return rows.find((row) => row.sender_id === userId && row.status === "pending")?.id;
  }

  async function acceptFrom(user: SearchUserResult, requestId: string) {
    setBusyId(user.id);
    setNotice(null);
    try {
      const accepted = await acceptFriendRequest(requestId);
      setUsers((current) => current.map((item) => item.id === user.id ? {
        ...item,
        relationship_status: "friends",
        request_id: null,
      } : item));
      const chat = {
        name: user.display_name,
        avatar: avatarOf(user),
        online: isUserOnline(user.id) || user.status === "online",
        backendId: accepted.chat_id ?? undefined,
        userId: user.id,
      };
      onAcceptedFriend?.(chat);
      onOpenChat(chat);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not accept the request.";
      // Handled elsewhere already — the cached row is simply out of date.
      if (/only pending|not found/i.test(message)) await loadDirectory();
      else setNotice(message);
    } finally {
      setBusyId(null);
    }
  }

  async function handleAction(user: SearchUserResult) {
    if (busyId) return;
    if (user.relationship_status === "friends") {
      onOpenChat({
        name: user.display_name,
        avatar: avatarOf(user),
        online: isUserOnline(user.id) || user.status === "online",
        userId: user.id,
      });
      return;
    }
    if (user.relationship_status === "pending_incoming") {
      // A row loaded before the request arrived carries no request_id. Without
      // this lookup the click fell through to "send a request" and 409'd.
      const requestId = user.request_id ?? await incomingRequestIdFor(user.id).catch(() => undefined);
      if (requestId) {
        await acceptFrom(user, requestId);
        return;
      }
    }
    if (user.relationship_status === "pending_outgoing") {
      onOpenRequests();
      return;
    }

    setBusyId(user.id);
    setNotice(null);
    try {
      const request = await sendFriendRequest(user.id);
      setUsers((current) => current.map((item) => item.id === user.id ? {
        ...item,
        relationship_status: "pending_outgoing",
        request_id: request.id,
      } : item));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not send the request.";
      if (/already/i.test(message)) {
        // Already friends, or a request already crossed in flight.
        const requestId = await incomingRequestIdFor(user.id).catch(() => undefined);
        setBusyId(null);
        if (requestId) {
          await acceptFrom(user, requestId);
          return;
        }
        await loadDirectory();
      } else {
        setNotice(message);
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="global-search-page">
      <header className="global-search-header">
        <button className="mobile-control" onClick={onOpenMenu} aria-label="Open menu"><Menu /></button>
        <div>
          <span>Discover</span>
          <h1>Search</h1>
          <p className="search-subtitle">
            REST search + Socket.IO presence
            {live ? <i className="live-pill"><Radio /> Live</i> : null}
          </p>
        </div>
        <kbd>Ctrl K</kbd>
      </header>
      <div className="global-search-scroll premium-scroll">
        <div className="global-search-content">
          {notice ? (
            <p className="request-notice" role="alert">
              {notice}
              <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X /></button>
            </p>
          ) : null}

          <label className="global-search-input">
            <Search />
            <input
              ref={inputRef}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
              placeholder="All website users — filter by name…"
              autoFocus
              autoComplete="off"
            />
            {loading ? <LoaderCircle className="spin" /> : query ? <button type="button" onClick={() => setQuery("")}><X /></button> : null}
          </label>

          <div className="search-results" style={{ marginTop: 18 }}>
            <section>
              <h2>
                <UserRound /> Users
                <span>
                  {sortedUsers.filter((user) => isUserOnline(user.id) || user.status === "online").length} online · {sortedUsers.length}
                </span>
              </h2>
              {loading && sortedUsers.length === 0 ? (
                <div className="search-empty compact"><LoaderCircle className="spin" /><p>Loading website users…</p></div>
              ) : sortedUsers.length === 0 ? (
                <div className="search-empty compact">
                  <p>{query.trim() ? `No users found for “${query.trim()}”.` : "No other registered users yet."}</p>
                </div>
              ) : (
                sortedUsers.map((user) => {
                  const label = buttonLabel(user);
                  const busy = busyId === user.id;
                  const online = isUserOnline(user.id) || user.status === "online";
                  return (
                    <article key={user.id}>
                      <img src={avatarOf(user)} alt="" />
                      <div>
                        <strong>{user.display_name}</strong>
                        <span>@{user.username}{user.mutual_friends ? ` · ${user.mutual_friends} mutual` : ""}</span>
                        <small className={online ? "online" : ""}>{online ? "Online" : "Offline"}</small>
                      </div>
                      <button
                        type="button"
                        disabled={busy || label === "Request Sent"}
                        onClick={() => void handleAction(user)}
                      >
                        {busy ? <LoaderCircle className="spin" /> : label === "Friends" || label === "Accept" ? <MessageCircle /> : <Send />}
                        {busy ? "…" : label === "Friends" ? "Message" : label}
                      </button>
                    </article>
                  );
                })
              )}
            </section>
          </div>
        </div>
      </div>
    </section>
  );
}
