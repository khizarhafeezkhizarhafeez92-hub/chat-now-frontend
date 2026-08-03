"use client";

import {
  ChevronLeft, ChevronRight, Clock3, Download, Eye, Forward,
  Image as ImageIcon, Lock, MoreVertical, Palette, Pause, Play, Plus,
  Search, Send, Smile, Trash2, Type, Upload, Users, X,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import EmojiPicker from "./emoji-picker";
import { API_URL, getAccessToken } from "./lib/api";
import { fallbackAvatar, resolveMediaUrl } from "./lib/media";

type StatusType = "image" | "video" | "gif" | "text";
type Privacy = "everyone" | "contacts" | "custom" | "hide" | "only";
type StatusFilter = "Recent" | "Viewed" | "Muted" | "Archived";

type StatusItem = {
  id: string;
  userId: string;
  userName: string;
  userAvatar: string;
  type: StatusType;
  fileUrl?: string;
  textContent?: string;
  caption?: string;
  backgroundColor: string;
  textColor: string;
  font: string;
  privacy: Privacy;
  createdAt: string;
  expiresAt: string;
  viewed: boolean;
  views: number;
  reactions: Record<string, number>;
  muted?: boolean;
  archived?: boolean;
};

type ApiStatus = {
  id: string | number;
  user_id: string;
  user_name: string;
  user_avatar: string;
  type: StatusType;
  file_url?: string;
  text_content?: string;
  caption?: string;
  background_color?: string;
  text_color?: string;
  font?: string;
  privacy?: Privacy;
  created_at: string;
  expires_at: string;
  viewed?: boolean;
  views?: number;
  reactions?: Record<string, number>;
};

const LOCAL_KEY = "chatx-local-statuses";
const quickStatusReactions = ["❤️","😂","😍","😮","🔥","👏","👍","😭"];
const backgrounds = ["#0c887e","#5940b7","#b83968","#bd6d1f","#175a8a","#181e3b","#101c2f"];
const textColors = ["#ffffff","#14f1d9","#ffe66d","#ff8ca3","#bda4ff"];

function authHeaders(extra: HeadersInit = {}): HeadersInit {
  const token = getAccessToken();
  return token ? { ...extra, Authorization: `Bearer ${token}` } : extra;
}

function normalizeStatus(status: ApiStatus): StatusItem {
  return {
    id:String(status.id), userId:status.user_id, userName:status.user_name,
    // Avatars come back as relative upload paths and 404 unless prefixed.
    userAvatar:resolveMediaUrl(status.user_avatar) ?? fallbackAvatar(status.user_name),
    type:status.type, fileUrl:resolveMediaUrl(status.file_url) ?? undefined,
    textContent:status.text_content, caption:status.caption, backgroundColor:status.background_color ?? "#17213d",
    textColor:status.text_color ?? "#fff", font:status.font ?? "Modern", privacy:status.privacy ?? "contacts",
    createdAt:status.created_at, expiresAt:status.expires_at, viewed:Boolean(status.viewed), views:status.views ?? 0,
    reactions:status.reactions ?? {},
  };
}

function timeAgo(date: string) {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 60000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function readLocalStatuses() {
  try {
    const stored = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? "[]") as StatusItem[];
    return stored.filter((status) => new Date(status.expiresAt).getTime() > Date.now());
  } catch {
    return [];
  }
}

export default function StatusPage({
  currentUser,
  onReply,
}: {
  currentUser: { id?: string | null; name: string; avatar: string };
  onReply: (userName: string, message: string) => void;
}) {
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [storyIndex, setStoryIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("Recent");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadType, setUploadType] = useState<StatusType>("text");
  const [file, setFile] = useState<File | null>(null);
  const [filePreview, setFilePreview] = useState("");
  const [textContent, setTextContent] = useState("");
  const [caption, setCaption] = useState("");
  const [backgroundColor, setBackgroundColor] = useState(backgrounds[0]);
  const [textColor, setTextColor] = useState("#ffffff");
  const [font, setFont] = useState("Modern");
  const [privacy, setPrivacy] = useState<Privacy>("contacts");
  const [rotation, setRotation] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [filterStyle, setFilterStyle] = useState("none");
  const [videoMuted, setVideoMuted] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [reply, setReply] = useState("");
  const [reactionOpen, setReactionOpen] = useState(false);
  const [viewsOpen, setViewsOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [apiOnline, setApiOnline] = useState(false);
  const [posting, setPosting] = useState(false);
  // currentUser.id can still be loading when this page mounts, and the "me"
  // fallback never matches the real user id the server stamps on a status — so
  // our own updates failed the "is this mine?" test and were listed under
  // Recent instead of My Status. A status we create tells us the real id.
  const [knownMyId, setKnownMyId] = useState<string | null>(null);
  const myUserId = currentUser.id || knownMyId || "me";
  // Optimistic statuses awaiting their server row, so a feed refresh cannot
  // drop them and make a just-posted update disappear until the next fetch.
  const pendingIdsRef = useRef<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);

  /** Replace the feed while keeping still-unconfirmed local statuses on screen. */
  const applyFeed = useCallback((rows: StatusItem[]) => {
    setStatuses((current) => [
      ...current.filter((item) => pendingIdsRef.current.has(item.id)),
      ...rows,
    ]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadFeed() {
      try {
        const response = await fetch(`${API_URL}/api/v1/status/feed`, { headers: authHeaders() });
        if (!response.ok) throw new Error("Offline");
        const payload = await response.json() as ApiStatus[];
        if (!cancelled) {
          applyFeed(payload.map(normalizeStatus));
          setApiOnline(true);
        }
      } catch {
        if (!cancelled) applyFeed(readLocalStatuses());
      }
    }
    void loadFeed();
    return () => { cancelled = true; };
  }, [applyFeed, currentUser.name, currentUser.id]);

  useEffect(() => {
    if (!apiOnline) return;
    const socket = new WebSocket(`${API_URL.replace(/^http/,"ws")}/ws/status`);
    socket.onmessage = () => {
      fetch(`${API_URL}/api/v1/status/feed`, { headers: authHeaders() })
        .then((response) => response.json())
        .then((payload: ApiStatus[]) => applyFeed(payload.map(normalizeStatus)))
        .catch(() => undefined);
    };
    return () => socket.close();
  }, [apiOnline, applyFeed, currentUser.name]);

  const grouped = useMemo(() => {
    const clean = query.toLowerCase();
    const active = statuses.filter((status) =>
      new Date(status.expiresAt).getTime() > Date.now() &&
      status.userName.toLowerCase().includes(clean) &&
      (filter === "Recent" ? !status.muted && !status.archived :
       filter === "Viewed" ? status.viewed :
       filter === "Muted" ? status.muted :
       status.archived)
    );
    const map = new Map<string, StatusItem[]>();
    active.forEach((status) => map.set(status.userId, [...(map.get(status.userId) ?? []), status]));
    return Array.from(map.entries()).map(([userId, items]) => ({ userId, items:items.sort((a,b) => +new Date(a.createdAt)-+new Date(b.createdAt)) }));
  }, [filter, query, statuses]);

  // Your own updates live in the "My Status" card, so the Recent list shows
  // everyone else. The empty state has to use the same set or an all-mine feed
  // renders an empty list with no explanation.
  const othersGrouped = grouped.filter((group) => group.userId !== myUserId && group.userId !== "me");
  const myStatuses = statuses.filter((status) => status.userId === myUserId || status.userId === "me");
  const selectedGroup = grouped.find((group) => group.userId === selectedUserId);
  const selectedStatus = selectedGroup?.items[storyIndex];

  useEffect(() => {
    if (!selectedStatus || paused) return;
    const duration = selectedStatus.type === "video" ? 10000 : 7000;
    const timer = window.setInterval(() => {
      setProgress((value) => {
        if (value >= 99) {
          window.queueMicrotask(() => {
            if (!selectedGroup) return;
            if (storyIndex < selectedGroup.items.length - 1) setStoryIndex((index) => index + 1);
            else {
              const groupIndex = grouped.findIndex((group) => group.userId === selectedUserId);
              if (groupIndex < grouped.length - 1) { setSelectedUserId(grouped[groupIndex + 1].userId); setStoryIndex(0); }
              else setSelectedUserId(null);
            }
            setProgress(0);
          });
          return 0;
        }
        return value + 1000 / duration;
      });
    }, 100);
    return () => clearInterval(timer);
  }, [grouped, paused, selectedGroup, selectedStatus, selectedUserId, storyIndex]);

  function openStatus(userId: string, index = 0) {
    setSelectedUserId(userId);
    setStoryIndex(index);
    setProgress(0);
    setPaused(false);
    setStatuses((current) => current.map((status) => status.userId === userId ? { ...status, viewed:true, views:status.views + 1 } : status));
    const item = statuses.find((status) => status.userId === userId);
    if (item && apiOnline) void fetch(`${API_URL}/api/v1/status/${item.id}`, { headers: authHeaders() });
  }

  function moveStory(direction: -1 | 1) {
    if (!selectedGroup) return;
    const next = storyIndex + direction;
    if (next >= 0 && next < selectedGroup.items.length) setStoryIndex(next);
    else {
      const groupIndex = grouped.findIndex((group) => group.userId === selectedUserId);
      const nextGroup = grouped[groupIndex + direction];
      if (nextGroup) { setSelectedUserId(nextGroup.userId); setStoryIndex(direction > 0 ? 0 : nextGroup.items.length - 1); }
      else setSelectedUserId(null);
    }
    setProgress(0);
  }

  function chooseFile(selected?: File) {
    if (!selected) return;
    setFile(selected);
    setUploadType(selected.type.startsWith("video") ? "video" : selected.type === "image/gif" ? "gif" : "image");
    const reader = new FileReader();
    reader.onload = () => setFilePreview(String(reader.result));
    reader.readAsDataURL(selected);
  }

  async function postStatus() {
    if (uploadType === "text" && !textContent.trim()) return setNotice("Write something first.");
    if (uploadType !== "text" && !file) return setNotice("Choose a file first.");
    const now = new Date();
    const localStatus: StatusItem = {
      id:`local-${Date.now()}`, userId:myUserId, userName:currentUser.name, userAvatar:currentUser.avatar,
      type:uploadType, fileUrl:filePreview || undefined, textContent:textContent.trim() || undefined, caption:caption.trim(),
      backgroundColor, textColor, font, privacy, createdAt:now.toISOString(),
      expiresAt:new Date(now.getTime()+24*60*60*1000).toISOString(), viewed:true, views:0, reactions:{},
    };
    // Shown straight away, and marked pending so a feed refresh arriving while
    // the upload is still running cannot drop it off the screen.
    pendingIdsRef.current.add(localStatus.id);
    setStatuses((current) => [localStatus, ...current]);
    const local = [localStatus, ...readLocalStatuses()];
    localStorage.setItem(LOCAL_KEY, JSON.stringify(local));
    setUploadOpen(false);
    resetEditor();
    if (apiOnline) {
      const body = new FormData();
      body.append("type", uploadType); body.append("caption", caption); body.append("text_content", textContent);
      body.append("background_color", backgroundColor); body.append("text_color", textColor); body.append("font", font); body.append("privacy", privacy);
      if (file) body.append("file", file);
      setPosting(true);
      try {
        const response = await fetch(`${API_URL}/api/v1/status`, { method:"POST", headers: authHeaders(), body });
        if (response.ok) {
          const created = normalizeStatus(await response.json() as ApiStatus);
          // The server row carries our real user id; adopt it so this update is
          // recognised as ours even if currentUser.id had not loaded yet.
          if (created.userId) setKnownMyId(created.userId);
          pendingIdsRef.current.delete(localStatus.id);
          setStatuses((current) => [created, ...current.filter((item) => item.id !== localStatus.id)]);
          localStorage.setItem(LOCAL_KEY, JSON.stringify(
            readLocalStatuses().filter((item) => item.id !== localStatus.id)));
        } else {
          pendingIdsRef.current.delete(localStatus.id);
          setNotice("Status saved on this device only — the server rejected the upload.");
        }
      } catch {
        // Keep the optimistic status; it stays in local storage for offline use.
        pendingIdsRef.current.delete(localStatus.id);
        setNotice("Status saved on this device only — could not reach the server.");
      } finally {
        setPosting(false);
      }
    }
  }

  function resetEditor() {
    setFile(null); setFilePreview(""); setTextContent(""); setCaption(""); setRotation(0); setZoom(1);
    setFilterStyle("none"); setVideoMuted(false); setNotice(""); setEmojiOpen(false);
  }

  function react(emoji: string) {
    if (!selectedStatus) return;
    setStatuses((current) => current.map((status) => status.id === selectedStatus.id ? { ...status, reactions:{ ...status.reactions, [emoji]:(status.reactions[emoji] ?? 0)+1 } } : status));
    setReactionOpen(false);
    if (apiOnline) void fetch(`${API_URL}/api/v1/status/${selectedStatus.id}/reaction`, { method:"POST", headers: authHeaders({ "Content-Type":"application/json" }), body:JSON.stringify({ emoji }) });
  }

  function sendReply(event: FormEvent) {
    event.preventDefault();
    if (!selectedStatus || !reply.trim()) return;
    onReply(selectedStatus.userName, `Replied to status: ${reply.trim()}`);
    if (apiOnline) void fetch(`${API_URL}/api/v1/status/${selectedStatus.id}/reply`, { method:"POST", headers: authHeaders({ "Content-Type":"application/json" }), body:JSON.stringify({ message:reply.trim() }) });
    setReply("");
    setSelectedUserId(null);
  }

  function deleteStatus(statusId: string) {
    setStatuses((current) => current.filter((status) => status.id !== statusId));
    const local = readLocalStatuses().filter((status) => status.id !== statusId);
    localStorage.setItem(LOCAL_KEY, JSON.stringify(local));
    if (apiOnline) void fetch(`${API_URL}/api/v1/status/${statusId}`, { method:"DELETE", headers: authHeaders() });
    setSelectedUserId(null);
  }

  return (
    <section className="status-page">
      <aside className="status-list-panel">
        <header><div><h1>Status</h1><span>Private to friends · disappears in 24h</span></div><button onClick={() => setUploadOpen(true)} aria-label="Add status"><Plus /></button></header>
        <button className="my-status-card" onClick={() => myStatuses.length ? openStatus(myUserId) : setUploadOpen(true)}>
          <div className={`status-avatar-ring mine ${myStatuses.length ? "" : "empty"}`}><img src={currentUser.avatar} alt="" /><i><Plus /></i></div>
          <div>
            <strong>My Status</strong>
            <span>{posting
              ? "Posting…"
              : myStatuses.length ? `${myStatuses.length} update${myStatuses.length > 1 ? "s" : ""}` : "Add a photo, video, text or voice update"}</span>
          </div>
          {myStatuses.length > 0
            ? <b>{myStatuses.reduce((sum,status) => sum+status.views,0)} views</b>
            : <i className="my-status-add" aria-hidden><Plus /></i>}
        </button>
        <label className="status-search"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search friends' statuses" /></label>
        <div className="status-filters">{(["Recent","Viewed","Muted"] as StatusFilter[]).map((item) => <button className={filter === item ? "active" : ""} key={item} onClick={() => setFilter(item)}>{item}</button>)}</div>
        <div className="status-updates premium-scroll">
          <h3>Friends&apos; status · {filter} updates</h3>
          {othersGrouped.map(({ userId, items }) => {
            const latest = items[items.length - 1];
            const unseen = items.some((item) => !item.viewed);
            return <button className="status-card" key={userId} onClick={() => openStatus(userId)}>
              <div className={`status-avatar-ring ${unseen ? "unseen" : "seen"}`}><img src={latest.userAvatar} alt="" /></div>
              <div><strong>{latest.userName}</strong><span>{timeAgo(latest.createdAt)} · {items.length} update{items.length > 1 ? "s" : ""}</span></div>
              <MoreVertical />
            </button>;
          })}
          {othersGrouped.length === 0 && <div className="no-statuses">
            <Clock3 />
            <strong>{filter === "Recent" ? "No status updates from your friends yet." : `No ${filter.toLowerCase()} updates`}</strong>
            {/* Say who can appear here — the list being empty is otherwise easy to
                read as "nobody posted" rather than "this is friends-only". */}
            <span>Only friends and shared group members appear here — never the public.</span>
          </div>}
        </div>
      </aside>

      <section className={`status-viewer-shell ${selectedStatus ? "open" : ""}`}>
        {!selectedStatus ? (
          <div className="status-empty-viewer"><div><Clock3 /></div><h2>Share a moment</h2><p>Post a photo, video, or thought that disappears after 24 hours.</p><button onClick={() => setUploadOpen(true)}><Plus /> Add status</button></div>
        ) : (
          <div className="status-viewer">
            <div className="status-media-backdrop" style={{ backgroundImage:selectedStatus.fileUrl ? `url(${selectedStatus.fileUrl})` : undefined, backgroundColor:selectedStatus.backgroundColor }} />
            <div className="story-progress">{selectedGroup?.items.map((item,index) => <i key={item.id}><b style={{ width:index < storyIndex ? "100%" : index === storyIndex ? `${progress}%` : "0%" }} /></i>)}</div>
            <header>
              <button className="viewer-close" onClick={() => setSelectedUserId(null)}><X /></button>
              <img src={selectedStatus.userAvatar} alt="" /><div><strong>{selectedStatus.userName}</strong><span>{timeAgo(selectedStatus.createdAt)}</span></div>
              <button onClick={() => setPaused((value) => !value)}>{paused ? <Play /> : <Pause />}</button>
              {selectedStatus.userId === "me" && <button onClick={() => deleteStatus(selectedStatus.id)}><Trash2 /></button>}
              <button><MoreVertical /></button>
            </header>
            <button className="story-nav previous" onClick={() => moveStory(-1)}><ChevronLeft /></button>
            <div className="status-media" onPointerDown={() => setPaused(true)} onPointerUp={() => setPaused(false)}>
              {selectedStatus.type === "text" && <div className="text-story" style={{ background:selectedStatus.backgroundColor, color:selectedStatus.textColor, fontFamily:selectedStatus.font === "Elegant" ? "Georgia,serif" : "inherit" }}>{selectedStatus.textContent}</div>}
              {(selectedStatus.type === "image" || selectedStatus.type === "gif") && <img src={selectedStatus.fileUrl} alt="" />}
              {selectedStatus.type === "video" && <video src={selectedStatus.fileUrl} autoPlay muted={false} playsInline />}
              {selectedStatus.caption && <p className="status-caption">{selectedStatus.caption}</p>}
            </div>
            <button className="story-nav next" onClick={() => moveStory(1)}><ChevronRight /></button>
            <div className="viewer-bottom">
              {selectedStatus.userId === "me" ? (
                <button className="status-views" onClick={() => setViewsOpen(true)}><Eye /> {selectedStatus.views} Views</button>
              ) : (
                <form onSubmit={sendReply}><input value={reply} onChange={(event) => setReply(event.target.value)} placeholder={`Reply to ${selectedStatus.userName}…`} /><button><Send /></button></form>
              )}
              <button onClick={() => setReactionOpen((value) => !value)}><Smile /></button>
              <button><Forward /></button><button><Download /></button>
              {reactionOpen && <div className="status-quick-reactions">{quickStatusReactions.map((emoji) => <button key={emoji} onClick={() => react(emoji)}>{emoji}</button>)}</div>}
            </div>
            <div className="status-reaction-counts">{Object.entries(selectedStatus.reactions).map(([emoji,count]) => <span key={emoji}>{emoji} {count}</span>)}</div>
          </div>
        )}
      </section>

      {uploadOpen && <div className="status-modal-overlay">
        <div className="status-upload-modal status-create-dialog">
          <header><div><h2>Create status</h2><span>Preview your update before publishing.</span></div><button onClick={() => { setUploadOpen(false); resetEditor(); }}><X /></button></header>
          <div className="status-create-tabs">
            <button className={uploadType === "text" ? "active" : ""} onClick={() => { setUploadType("text"); setFile(null); setFilePreview(""); }}><Type /> Text status</button>
            <button className={uploadType !== "text" ? "active" : ""} onClick={() => setUploadType("image")}><ImageIcon /> Photo or video</button>
          </div>

          <div className="status-create-body">
            <div className="status-create-canvas">
              {uploadType === "text" ? (
                <div className="text-status-editor" style={{ background:backgroundColor, color:textColor, fontFamily:font === "Elegant" ? "Georgia,serif" : "inherit" }}>
                  <textarea maxLength={500} value={textContent} onChange={(event) => setTextContent(event.target.value)} placeholder="Type a status…" autoFocus />
                  <button onClick={() => setEmojiOpen((value) => !value)}><Smile /></button>
                  {emojiOpen && <EmojiPicker compact onSelect={(emoji) => setTextContent((text) => text+emoji)} onClose={() => setEmojiOpen(false)} />}
                </div>
              ) : filePreview ? (
                <div className="media-status-editor">
                  {uploadType === "video" ? <video src={filePreview} controls muted={videoMuted} /> : <img src={filePreview} alt="" style={{ transform:`scale(${zoom}) rotate(${rotation}deg)`, filter:filterStyle }} />}
                </div>
              ) : (
                <label className="status-media-dropzone" htmlFor="status-media-input">
                  <i><Upload /></i><strong>Drop a photo or video</strong><span>Browse files or paste an image from your clipboard.</span><b>Browse files</b>
                </label>
              )}
              <input id="status-media-input" ref={fileInputRef} hidden type="file" accept="image/*,video/*" onChange={(event) => chooseFile(event.target.files?.[0])} />
            </div>

            <aside className="status-create-options">
              {uploadType === "text" ? (
                <>
                  <h3>Customize text</h3>
                  <div className="text-editor-controls">
                    <div><Palette />{backgrounds.map((color) => <button key={color} style={{ background:color }} className={backgroundColor === color ? "active" : ""} onClick={() => setBackgroundColor(color)} />)}</div>
                    <div><Type />{textColors.map((color) => <button key={color} style={{ background:color }} className={textColor === color ? "active" : ""} onClick={() => setTextColor(color)} />)}<select value={font} onChange={(event) => setFont(event.target.value)}><option>Modern</option><option>Elegant</option><option>Bold</option></select></div>
                  </div>
                </>
              ) : (
                <>
                  <div className="selected-media-name"><ImageIcon /><span>{file ? file.name : "No media selected"}</span></div>
                  <label className="status-caption-input">Add a caption<textarea maxLength={140} value={caption} onChange={(event) => setCaption(event.target.value)} placeholder="Add a caption…" /><small>{caption.length}/140 characters</small></label>
                  <button className="replace-media" onClick={() => fileInputRef.current?.click()}><ImageIcon /> {file ? "Replace media" : "Choose media"}</button>
                </>
              )}
              <div className="status-privacy"><Lock /><div><strong>Status privacy</strong><span>Who can see this update?</span></div><select value={privacy} onChange={(event) => setPrivacy(event.target.value as Privacy)}><option value="everyone">Everyone</option><option value="contacts">My Contacts</option><option value="custom">Custom</option><option value="hide">Hide From</option><option value="only">Only Share With</option></select></div>
              {notice && <div className="status-notice">{notice}</div>}
            </aside>
          </div>

          <footer className="status-create-footer">
            <small>Your status will be visible and disappear after 24 hours.</small>
            <button onClick={() => { setUploadOpen(false); resetEditor(); }}>Cancel</button>
            <button onClick={() => setNotice(uploadType === "text" ? "Text preview is shown on the left." : filePreview ? "Media preview is ready." : "Choose media to preview.")}><Eye /> Preview</button>
            <button className="post-status" onClick={postStatus}><Send /> Publish</button>
          </footer>
        </div>
      </div>}

      {viewsOpen && selectedStatus && <div className="status-modal-overlay"><div className="status-views-modal"><header><h2>Seen by</h2><button onClick={() => setViewsOpen(false)}><X /></button></header><div><Users /><strong>{selectedStatus.views} views</strong><span>View details update live when the backend is connected.</span></div>{["Alice Johnson","Ahmed Khan","Sarah Williams"].slice(0,Math.min(3,selectedStatus.views)).map((name,index) => <p key={name}><img src={`https://i.pravatar.cc/80?img=${index+20}`} alt="" /><b>{name}</b><time>{index+2}m ago</time></p>)}</div></div>}
    </section>
  );
}
