"use client";

import { Check, Clock3, Inbox, LoaderCircle, Menu, MessageCircle, Radio, Search, Send, UserPlus, UserRound, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  acceptFriendRequest, cancelFriendRequest, FriendRequestResult, listFriendRequests,
  rejectFriendRequest, SearchUserResult, searchBackendUsers, sendFriendRequest,
} from "./lib/api";
import { avatarUrlFor } from "./lib/media";
import { connectRealtime, getSocket, isUserOnline, subscribePresence, withLiveStatus } from "./lib/socket";

type RequestTab = "Incoming" | "Sent";

type OpenChatInput = {
  name: string;
  avatar: string;
  online?: boolean;
  backendId?: string;
  userId?: string;
};

function timeAgo(date: string) {
  const minutes = Math.max(1, Math.floor((Date.now() - new Date(date).getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const avatarOf = avatarUrlFor;

export default function RequestsPage({
  onOpenMenu, onOpenChat, currentUserId, onRequestsChanged,
}: {
  onOpenMenu: () => void;
  onOpenChat: (chat: OpenChatInput) => void;
  currentUserId?: string | null;
  onRequestsChanged?: (pendingIncoming: number) => void;
}) {
  const [tab, setTab] = useState<RequestTab>("Incoming");
  const [query, setQuery] = useState("");
  const [users, setUsers] = useState<SearchUserResult[]>([]);
  const [requests, setRequests] = useState<FriendRequestResult[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [listLoading, setListLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [presenceTick, setPresenceTick] = useState(0);
  const [live, setLive] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDirectory = useCallback(async () => {
    setSearchLoading(true);
    try {
      const results = await searchBackendUsers("", 100);
      setUsers(results.map((user) => withLiveStatus(user)));
    } catch {
      // Never show repeating load errors on this page.
    } finally {
      setSearchLoading(false);
    }
  }, []);

  const loadRequests = useCallback(async () => {
    try {
      const rows = await listFriendRequests();
      setRequests(rows);
      const pending = rows.filter((row) => row.receiver_id === currentUserId && row.status === "pending").length;
      onRequestsChanged?.(pending);
    } catch {
      // Keep current list; do not surface repeating banners.
    } finally {
      setListLoading(false);
    }
  }, [currentUserId, onRequestsChanged]);

  /** Pull both lists fresh. Every "the other side changed something" path ends here. */
  const resync = useCallback(async () => {
    await Promise.all([loadRequests(), loadDirectory()]);
  }, [loadRequests, loadDirectory]);

  useEffect(() => {
    void loadRequests();
    void loadDirectory();
  }, [loadRequests, loadDirectory]);

  const wasLiveRef = useRef(false);

  useEffect(() => subscribePresence(() => {
    setPresenceTick((value) => value + 1);
    const connected = Boolean(getSocket()?.connected);
    setLive(connected);
    // A load that failed while the server was unreachable leaves these lists empty
    // for good, so refill them the moment the connection comes back.
    if (connected && !wasLiveRef.current) {
      void loadDirectory();
      void loadRequests();
    }
    wasLiveRef.current = connected;
  }), [loadDirectory, loadRequests]);

  // An accept fires three events at once. Coalesce their confirmation fetches
  // so one accept costs one refresh instead of three.
  const resyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resyncSoon = useCallback(() => {
    if (resyncTimer.current) clearTimeout(resyncTimer.current);
    resyncTimer.current = setTimeout(() => {
      resyncTimer.current = null;
      void resync();
    }, 250);
  }, [resync]);

  useEffect(() => () => {
    if (resyncTimer.current) clearTimeout(resyncTimer.current);
  }, []);

  /** Flip both lists to "friends" straight from the event, then confirm against the server. */
  const applyAccepted = useCallback((peerIds: string[], requestId?: string, chatId?: string | null) => {
    setRequests((current) => current.map((row) => {
      const matches = requestId ? row.id === requestId : peerIds.includes(row.sender_id) || peerIds.includes(row.receiver_id);
      return matches ? { ...row, status: "accepted", chat_id: chatId ?? row.chat_id } : row;
    }));
    setUsers((current) => current.map((user) => peerIds.includes(user.id)
      ? { ...user, relationship_status: "friends", request_id: null }
      : user));
    resyncSoon();
  }, [resyncSoon]);

  useEffect(() => {
    const stop = connectRealtime({
      onFriendRequestNew: () => {
        // The directory rows carry the request id the Accept button needs, so
        // they have to be refreshed too — not just the request list below.
        void resync();
        setTab("Incoming");
      },
      // The backend fires all three of these on an accept. Handling each one
      // means a single dropped event cannot leave the sender stuck on "Pending".
      onFriendRequestAccepted: (payload) => {
        applyAccepted([payload.sender_id, payload.receiver_id], payload.id, payload.chat_id);
      },
      onContactAccepted: (payload) => {
        applyAccepted([payload.sender_id, payload.receiver_id], payload.id, payload.chat_id);
      },
      onConversationCreated: (payload) => {
        applyAccepted([payload.sender_id, payload.receiver_id], undefined, payload.chat_id);
      },
      onFriendRequestRejected: () => { void loadRequests(); },
      onFriendRequestCancelled: () => { void resync(); },
    });
    setLive(Boolean(getSocket()?.connected));
    return stop;
  }, [resync, loadRequests, applyAccepted]);

  // Last line of defence. If realtime is down the socket handlers above never
  // run, so refresh whenever the tab is looked at again and poll slowly while
  // the connection is missing. A stale "Pending" then corrects itself instead
  // of needing a manual page reload.
  useEffect(() => {
    const onFocus = () => { if (document.visibilityState === "visible") void resync(); };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const timer = setInterval(() => {
      if (!getSocket()?.connected) void resync();
    }, 15000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      clearInterval(timer);
    };
  }, [resync]);

  const sortedUsers = useMemo(() => {
    void presenceTick;
    const clean = query.trim().toLowerCase();
    const filtered = users.filter((user) => {
      if (!clean) return true;
      const name = (user.display_name || "").toLowerCase();
      const username = (user.username || "").toLowerCase();
      const email = (user.email || "").toLowerCase();
      return name.includes(clean) || username.includes(clean) || email.includes(clean);
    });
    return filtered
      .map((user) => withLiveStatus(user))
      .sort((a, b) => {
        const aOnline = isUserOnline(a.id) || a.status === "online" ? 0 : 1;
        const bOnline = isUserOnline(b.id) || b.status === "online" ? 0 : 1;
        if (aOnline !== bOnline) return aOnline - bOnline;
        return (a.display_name || "").localeCompare(b.display_name || "");
      });
  }, [users, query, presenceTick]);

  const visible = useMemo(() => {
    if (!currentUserId) return [];
    return requests
      .filter((request) => tab === "Incoming"
        ? request.receiver_id === currentUserId
        : request.sender_id === currentUserId)
      .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
  }, [requests, tab, currentUserId]);

  const pendingIncoming = requests.filter((request) => request.receiver_id === currentUserId && request.status === "pending").length;

  /** Find this user's live incoming request id, in case the cached row is stale. */
  async function incomingRequestIdFor(userId: string) {
    const rows = await listFriendRequests();
    setRequests(rows);
    return rows.find((row) =>
      row.sender_id === userId && row.receiver_id === currentUserId && row.status === "pending")?.id;
  }

  async function sendRequest(user: SearchUserResult) {
    if (busyId || user.relationship_status === "pending_outgoing" || user.relationship_status === "friends") return;
    const online = isUserOnline(user.id) || user.status === "online";
    if (user.relationship_status === "pending_incoming") {
      // A directory row loaded before the request arrived has no request_id, and
      // without one this used to fall through to "send a request" and 409.
      const requestId = user.request_id ?? await incomingRequestIdFor(user.id).catch(() => undefined);
      if (requestId) {
        await accept(requestId, user.display_name, avatarOf(user), online, user.id);
        return;
      }
    }
    setBusyId(user.id);
    setNotice(null);
    try {
      const created = await sendFriendRequest(user.id);
      setUsers((current) => current.map((item) => item.id === user.id ? {
        ...item,
        relationship_status: "pending_outgoing",
        request_id: created.id,
      } : item));
      await loadRequests();
      setTab("Sent");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not send the request.";
      // "already friends" / "a pending request already exists" mean this row was
      // simply out of date. Resync and let the button settle on the right action.
      if (/already/i.test(message)) {
        const requestId = await incomingRequestIdFor(user.id).catch(() => undefined);
        if (requestId) {
          setBusyId(null);
          await accept(requestId, user.display_name, avatarOf(user), online, user.id);
          return;
        }
        await resync();
      } else {
        setNotice(message);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function accept(requestId: string, name: string, avatar: string, online: boolean, userId: string) {
    setBusyId(requestId);
    setNotice(null);
    try {
      const accepted = await acceptFriendRequest(requestId);
      // Update from the response first so the card flips the moment the call
      // returns, rather than waiting on the follow-up fetch.
      setRequests((current) => current.map((row) => row.id === requestId
        ? { ...row, status: "accepted", chat_id: accepted.chat_id ?? row.chat_id }
        : row));
      setUsers((current) => current.map((item) => item.id === userId ? {
        ...item,
        relationship_status: "friends",
        request_id: null,
      } : item));
      onOpenChat({
        name,
        avatar,
        online,
        backendId: accepted.chat_id ?? undefined,
        userId,
      });
      resyncSoon();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not accept the request.";
      // Already accepted elsewhere, or already withdrawn — the list is stale.
      if (/only pending|not found/i.test(message)) await resync();
      else setNotice(message);
    } finally {
      setBusyId(null);
    }
  }

  async function respond(action: () => Promise<unknown>, failure: string) {
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : failure);
    }
    await resync();
  }

  return (
    <section className="requests-page">
      <header className="requests-header">
        <button className="mobile-control" onClick={onOpenMenu} aria-label="Open menu"><Menu /></button>
        <div>
          <span>Connections</span>
          <h1>Chat requests</h1>
          <p>
            REST friend requests + Socket.IO live sync
            {live ? <i className="live-pill"><Radio /> Live</i> : null}
          </p>
        </div>
        {pendingIncoming > 0 && <b>{pendingIncoming} pending</b>}
      </header>

      <div className="requests-content">
        {notice ? (
          <p className="request-notice" role="alert">
            {notice}
            <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss"><X /></button>
          </p>
        ) : null}

        <label className="requests-search">
          <Search />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            placeholder="All website users — filter by name…"
            aria-label="Search users to request"
            autoComplete="off"
          />
          {searchLoading ? <LoaderCircle className="spin" /> : query ? <button type="button" onClick={() => setQuery("")}><X /></button> : null}
        </label>

        <div className="request-find-panel">
          <header>
            <h2><UserPlus /> Find people</h2>
            <span>
              {searchLoading
                ? "Loading…"
                : `${sortedUsers.filter((user) => user.status === "online" || isUserOnline(user.id)).length} online · ${sortedUsers.length} total`}
            </span>
          </header>
          {searchLoading && sortedUsers.length === 0 ? (
            <div className="request-find-empty"><LoaderCircle className="spin" /><p>Loading website users…</p></div>
          ) : sortedUsers.length === 0 ? (
            <div className="request-find-empty">
              <p>{query.trim() ? `No users found for “${query.trim()}”.` : "No other registered users yet."}</p>
              <small>People appear here after they Create Account.</small>
            </div>
          ) : (
            <div className="request-find-list">
              {sortedUsers.map((user) => {
                const online = isUserOnline(user.id) || user.status === "online";
                const label = user.relationship_status === "pending_outgoing" ? "Request Sent"
                  : user.relationship_status === "pending_incoming" ? "Accept"
                    : user.relationship_status === "friends" ? "Friends"
                      : "Send Request";
                return (
                  <article key={user.id} className={online ? "is-online" : ""}>
                    <div className="request-find-avatar">
                      <img src={avatarOf(user)} alt="" />
                      <i className={online ? "online" : ""} />
                    </div>
                    <div>
                      <strong>{user.display_name}</strong>
                      <span>@{user.username} · <b className={online ? "online" : ""}>{online ? "Online" : "Offline"}</b></span>
                    </div>
                    <button
                      type="button"
                      disabled={busyId === user.id || label === "Request Sent" || label === "Friends"}
                      onClick={() => void sendRequest(user)}
                    >
                      {busyId === user.id ? <LoaderCircle className="spin" /> : label === "Accept" ? <Check /> : <Send />}
                      {busyId === user.id ? "…" : label}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </div>

        <div className="request-tabs">
          {(["Incoming", "Sent"] as RequestTab[]).map((item) => (
            <button className={tab === item ? "active" : ""} key={item} onClick={() => setTab(item)}>
              {item === "Incoming" ? <Inbox /> : <Send />}
              {item}
              {item === "Incoming" && pendingIncoming > 0 && <b>{pendingIncoming}</b>}
            </button>
          ))}
        </div>

        <div className="request-list premium-scroll">
          {listLoading ? (
            <div className="requests-empty"><LoaderCircle className="spin" /><h2>Loading requests…</h2></div>
          ) : visible.length === 0 ? (
            <div className="requests-empty">
              <UserRound />
              <h2>No {tab.toLowerCase()} requests</h2>
              <p>{tab === "Incoming" ? "Incoming requests appear here instantly via Socket.IO." : "Search a user above and tap Send Request."}</p>
            </div>
          ) : visible.map((request) => {
            const incoming = request.receiver_id === currentUserId;
            const other = incoming ? request.sender : request.receiver;
            if (!other) return null;
            const online = isUserOnline(other.id) || other.status === "online";
            return (
              <article className={`request-card ${request.status}`} key={request.id}>
                <div className="request-avatar">
                  <img src={avatarOf(other)} alt="" />
                  <i className={online ? "online" : ""} />
                </div>
                <div className="request-copy">
                  <h2>{other.display_name}</h2>
                  <strong>@{other.username}</strong>
                  <p>{incoming ? `${other.display_name} wants to chat with you.` : `You sent ${other.display_name} a chat request.`}</p>
                  <small><Clock3 /> {timeAgo(request.created_at)} · {online ? "Online" : "Offline"}</small>
                </div>
                <div className="request-actions">
                  {request.status === "pending" && incoming && (
                    <>
                      <button className="accept" disabled={busyId === request.id} onClick={() => void accept(request.id, other.display_name, avatarOf(other), online, other.id)}>
                        <Check /> Accept
                      </button>
                      <button className="decline" disabled={busyId === request.id} onClick={() => void respond(() => rejectFriendRequest(request.id), "Could not decline the request.")}>
                        <X /> Decline
                      </button>
                    </>
                  )}
                  {request.status === "pending" && !incoming && (
                    <>
                      <span className="pending"><Clock3 /> Pending</span>
                      <button className="cancel" onClick={() => void respond(() => cancelFriendRequest(request.id), "Could not cancel the request.")}>Cancel request</button>
                    </>
                  )}
                  {request.status === "accepted" && (
                    <button className="message" onClick={() => onOpenChat({
                      name: other.display_name,
                      avatar: avatarOf(other),
                      online,
                      backendId: request.chat_id ?? undefined,
                      userId: other.id,
                    })}>
                      <MessageCircle /> Message
                    </button>
                  )}
                  {request.status === "rejected" && <span className="declined-label">Declined</span>}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
