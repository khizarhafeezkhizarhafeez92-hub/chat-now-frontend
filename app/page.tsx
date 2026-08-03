"use client";

import {
  CheckCheck, CircleUserRound, FileText, Heart, Info, Link2, ListPlus, MinusCircle,
  LogOut, Menu, MessageCircle, Mic, Moon, MoreVertical, Paperclip, Phone, PhoneIncoming, PhoneMissed, PhoneOutgoing, Plus, Search,
  Send, Settings, Smile, Sparkles, Square, SquareCheck, Sun, Timer, Trash2, UserPlus, UserRound, UserRoundPlus, Video, Volume2, X, XCircle,
} from "lucide-react";
import {
  CSSProperties, FormEvent, UIEvent, useEffect, useLayoutEffect, useMemo, useRef, useState,
} from "react";
import AttachmentMenu, { AttachmentAction } from "./attachment-menu";
import AiPage from "./ai-page";
import BrandMark from "./brand-mark";
import EmojiPicker, { quickReactions } from "./emoji-picker";
import EntryScreen from "./entry-screen";
import OnboardingFlow, { OnboardingPrefs } from "./onboarding-flow";
import ProfilePage from "./profile-page";
import ProfileSettings from "./profile-settings";
import RequestsPage from "./requests-page";
import SearchPage from "./search-page";
import StatusPage from "./status-page";
import VoiceCallSystem, { CallRecord, CallTarget, VoiceRecognition, readCallHistory } from "./voice-call";
import {
  acceptFriendRequest, addBackendReaction, API_URL, BackendUser, clearTokens, getCurrentUser,
  hasBackendSession, listBackendMessages, listDirectConversations, listFriendRequests,
  logoutBackend, markMessagesDelivered, markMessagesSeen, openDirectChat,
  searchBackendUsers, sendBackendMessage, sendFriendRequest, updateAvatar, updateCurrentUser,
  uploadBackendFile, deleteBackendChat,
} from "./lib/api";
import { AttachmentKind, attachmentKind, fallbackAvatar, resolveMediaUrl } from "./lib/media";
import {
  connectRealtime, disconnectRealtime, emitProfileUpdate, emitTypingStart, emitTypingStop, isUserOnline,
  joinChatRoom, leaveChatRoom, subscribePresence,
} from "./lib/socket";

type Chat = {
  id: number;
  backendId?: string;
  userId?: string;
  name: string;
  preview: string;
  time: string;
  avatar: string;
  unread?: number;
  online?: boolean;
  group?: boolean;
  favourite?: boolean;
  lists?: string[];
  disappearing?: "off" | "24h" | "7d" | "90d";
};

/** Two rows describe the same person when they share a user, a chat, or (for
 *  purely local placeholder rows that have neither) a name. */
function sameContact(item: Chat, other: { userId?: string; backendId?: string; name: string }) {
  if (other.userId && item.userId) return item.userId === other.userId;
  if (other.backendId && item.backendId) return item.backendId === other.backendId;
  // No shared identifier to compare — only local placeholder rows may match by name.
  return !item.userId && !other.userId && item.name === other.name;
}

function isPlaceholderAvatar(url?: string) {
  return !url || url.includes("dicebear");
}

type Message = {
  id: number;
  backendId?: string;
  text?: string;
  time: string;
  sent?: boolean;
  status?: "sent" | "delivered" | "seen";
  file?: { name: string; size: string; url?: string; kind?: AttachmentKind };
  audioUrl?: string;
};

/**
 * Attachment fields for a message coming back from the API. The file URL used
 * to be dropped on the floor, so every attachment — pictures included — could
 * only ever render as a generic document row.
 */
function attachmentOf(input: { content?: string | null; message_type?: string | null; file_url?: string | null }) {
  const url = resolveMediaUrl(input.file_url);
  if (!url) return {};
  const kind = attachmentKind(input.message_type, input.file_url, input.content);
  if (kind === "audio") return { audioUrl: url };
  return { file: { name: input.content || kind, size: kind, url, kind } };
}

const nav = [
  ["Chats", MessageCircle],
  ["Search", Search],
  ["Requests", UserPlus],
  ["Calls", Phone],
  ["Status", CircleUserRound],
  ["ChatX AI", Sparkles],
  ["Profile", UserRound],
  ["Settings", Settings],
] as const;

const CHAT_ROW_HEIGHT = 70;
const MESSAGE_ROW_HEIGHT = 110;
const MESSAGE_HEADER_HEIGHT = 108;
const OVERSCAN = 6;

export default function Home() {
  const [enteredWebsite, setEnteredWebsite] = useState(false);
  const [onboardingUser, setOnboardingUser] = useState<BackendUser | null>(null);
  const [profileName, setProfileName] = useState("ChatX User");
  const [profileAvatar, setProfileAvatar] = useState("https://i.pravatar.cc/120?img=11");
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [accent, setAccent] = useState("#8b5cf6");
  const [wallpaper, setWallpaper] = useState("");
  const [reduceMotion, setReduceMotion] = useState(false);
  const [highContrast, setHighContrast] = useState(false);
  const [activeChat, setActiveChat] = useState(0);
  const [chatItems, setChatItems] = useState<Chat[]>([]);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [activeNav, setActiveNav] = useState("Chats");
  const [filter, setFilter] = useState("All");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [mobilePanel, setMobilePanel] = useState<"nav" | "chats" | null>(null);
  const [toast, setToast] = useState("");
  const [chatRange, setChatRange] = useState({ start: 0, end: 20 });
  const [messageRange, setMessageRange] = useState({ start: 0, end: 20 });
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [callRequest, setCallRequest] = useState<CallTarget | null>(null);
  const [callHistory, setCallHistory] = useState<CallRecord[]>([]);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const [reactionTarget, setReactionTarget] = useState<number | null>(null);
  const [fullReactionTarget, setFullReactionTarget] = useState<number | null>(null);
  const [reactions, setReactions] = useState<Record<number, Record<string, number>>>({});
  const [voiceDictating, setVoiceDictating] = useState(false);
  const [voicePhase, setVoicePhase] = useState<"idle" | "recording" | "preview">("idle");
  const [voiceSeconds, setVoiceSeconds] = useState(0);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState<string | null>(null);
  const [voiceSending, setVoiceSending] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const voiceChunksRef = useRef<Blob[]>([]);
  const voiceBlobRef = useRef<Blob | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [listsMenuOpen, setListsMenuOpen] = useState(false);
  const [contactInfoOpen, setContactInfoOpen] = useState(false);
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [chatSearchQuery, setChatSearchQuery] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<number[]>([]);
  const [disappearOpen, setDisappearOpen] = useState(false);
  const chatMenuRef = useRef<HTMLDivElement>(null);
  const [peopleVersion, setPeopleVersion] = useState(0);
  const [matchedPeople, setMatchedPeople] = useState<Array<{
    id: string; name: string; username: string; avatar: string; online?: boolean;
    relationship_status: string; request_id?: string | null;
  }>>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [presenceTick, setPresenceTick] = useState(0);
  const [peerTyping, setPeerTyping] = useState(false);
  const activeBackendChatRef = useRef<string | null>(null);
  // Chat requested from Requests/Search, resolved to a row id once it exists.
  const pendingOpenRef = useRef<{ userId?: string; backendId?: string; name: string } | null>(null);
  const typingTimerRef = useRef<number | null>(null);
  const chatListRef = useRef<HTMLDivElement>(null);
  const messageAreaRef = useRef<HTMLDivElement>(null);
  const savedChatScrollRef = useRef(0);
  const restoreMessagesRef = useRef<{ height: number; top: number } | null>(null);
  const scrollToLatestRef = useRef(true);
  const loadingOlderRef = useRef(false);
  const canLoadOlderRef = useRef(false);
  const initialPositionedRef = useRef(false);
  const messageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachmentActionRef = useRef<AttachmentAction>("document");
  const voiceRecognitionRef = useRef<VoiceRecognition | null>(null);
  const longPressRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef(false);

  const selectedBase = chatItems.find((chat) => chat.id === activeChat) ?? chatItems[0] ?? null;
  const selected = selectedBase
    ? { ...selectedBase, online: selectedBase.userId ? isUserOnline(selectedBase.userId) : Boolean(selectedBase.online) }
    : null;
  const sectionNoun: Record<string, string> = {
    Chats: "Chat", Calls: "Call", Status: "Status",
  };
  const visibleChats = useMemo(() => {
    void presenceTick;
    return chatItems
      .map((chat) => ({
        ...chat,
        online: chat.userId ? isUserOnline(chat.userId) : Boolean(chat.online),
      }))
      .filter((chat) => {
        const match = `${chat.name} ${chat.preview}`.toLowerCase().includes(query.toLowerCase());
        if (activeNav !== "Chats") return match;
        if (filter === "Unread") return match && Boolean(chat.unread);
        if (filter === "Favorites") return match && Boolean(chat.online);
        if (filter === "Groups") return match && Boolean(chat.group);
        return match;
      })
      .sort((a, b) => {
        const aOnline = a.online ? 0 : 1;
        const bOnline = b.online ? 0 : 1;
        if (aOnline !== bOnline) return aOnline - bOnline;
        return a.name.localeCompare(b.name);
      });
  }, [activeNav, chatItems, filter, query, presenceTick]);

  const panelTitle = activeNav === "Chats"
    ? `All Chats ? ${visibleChats.filter((chat) => chat.online).length} online`
    : activeNav;

  function avatarFor(name: string, avatarUrl?: string | null) {
    return resolveMediaUrl(avatarUrl) ?? fallbackAvatar(name);
  }

  function formatChatTime(value?: string | null) {
    if (!value) return "";
    return new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }

  function upsertContactChat(input: {
    userId: string;
    name: string;
    avatar: string;
    backendId?: string;
    online?: boolean;
    preview?: string;
    time?: string;
    unread?: number;
  }) {
    setChatItems((current) => {
      const existing = current.find((item) => item.userId === input.userId || (input.backendId && item.backendId === input.backendId));
      if (existing) {
        return current.map((item) => item.id === existing.id ? {
          ...item,
          userId: input.userId,
          name: input.name,
          avatar: input.avatar,
          backendId: input.backendId || item.backendId,
          online: input.online ?? item.online,
          preview: input.preview ?? item.preview,
          time: input.time ?? item.time,
          unread: input.unread ?? item.unread,
        } : item);
      }
      const nextId = Math.max(0, ...current.map((item) => item.id), 0) + 1;
      return [{
        id: nextId,
        userId: input.userId,
        backendId: input.backendId,
        name: input.name,
        avatar: input.avatar,
        online: input.online,
        preview: input.preview || "Say hello!",
        time: input.time || "Now",
        unread: input.unread,
      }, ...current];
    });
  }

  async function loadContactConversations() {
    if (!hasBackendSession()) return;
    try {
      const rows = await listDirectConversations();
      setChatItems((current) => {
        const byUserId = new Map(current.filter((item) => item.userId).map((item) => [item.userId!, item]));
        const usedIds = new Set<number>();
        let nextId = Math.max(0, ...current.map((item) => item.id), 0) + 1;
        const takeId = (preferred?: number) => {
          if (preferred != null && preferred > 0 && !usedIds.has(preferred)) {
            usedIds.add(preferred);
            return preferred;
          }
          while (usedIds.has(nextId)) nextId += 1;
          const id = nextId;
          usedIds.add(id);
          nextId += 1;
          return id;
        };
        const next = rows.map((row) => {
          const existing = byUserId.get(row.peer.id);
          return {
            id: takeId(existing?.id),
            userId: row.peer.id,
            backendId: row.chat_id,
            name: row.peer.display_name,
            avatar: avatarFor(row.peer.display_name, row.peer.avatar_url),
            online: isUserOnline(row.peer.id) || row.peer.status === "online",
            preview: row.last_message || existing?.preview || "Say hello!",
            time: formatChatTime(row.last_message_at) || existing?.time || "",
            unread: row.unread_count || undefined,
            group: false,
          } satisfies Chat;
        });
        return next;
      });
      rows.forEach((row) => joinChatRoom(row.chat_id));
    } catch {
      // Keep existing chats if sync fails
    }
  }

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const storedTheme = localStorage.getItem("chatx-theme");
      if (storedTheme === "light") setTheme("light");
      const storedProfileName = localStorage.getItem("chatx-profile-name");
      if (storedProfileName) setProfileName(storedProfileName);
      const storedProfileAvatar = localStorage.getItem("chatx-profile-avatar");
      // Older builds saved the raw relative path, so resolve on read too.
      if (storedProfileAvatar) setProfileAvatar(resolveMediaUrl(storedProfileAvatar) ?? storedProfileAvatar);
      try {
        const savedSettings = JSON.parse(localStorage.getItem("chatx-settings") ?? "{}") as {
          theme?: "light" | "dark" | "system"; accent?: string; wallpaper?: string;
          reduceMotion?: boolean; highContrast?: boolean;
        };
        if (savedSettings.theme) {
          const resolvedTheme = savedSettings.theme === "system"
            ? window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"
            : savedSettings.theme;
          setTheme(resolvedTheme);
        }
        if (savedSettings.accent) {
          setAccent(savedSettings.accent === "#20b8b0" ? "#8b5cf6" : savedSettings.accent);
        }
        if (savedSettings.wallpaper) setWallpaper(savedSettings.wallpaper);
        setReduceMotion(Boolean(savedSettings.reduceMotion));
        setHighContrast(Boolean(savedSettings.highContrast));
      } catch {
        // Ignore malformed local settings and use defaults.
      }
      setCallHistory(readCallHistory());
      if (hasBackendSession()) {
        void getCurrentUser()
          .then((user) => {
            setCurrentUserId(user.id);
            setProfileName(user.display_name);
            if (user.avatar_url) setProfileAvatar(user.avatar_url.startsWith("http") ? user.avatar_url : `${API_URL}${user.avatar_url}`);
            setEnteredWebsite(true);
            void loadContactConversations();
          })
          .catch(() => clearTokens());
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!enteredWebsite || !hasBackendSession()) return;
    void loadContactConversations();
  }, [enteredWebsite]);

  useEffect(() => subscribePresence(() => setPresenceTick((value) => value + 1)), []);

  useEffect(() => {
    if (!enteredWebsite || !hasBackendSession()) return;
    const stop = connectRealtime({
      onFriendRequestNew: () => {
        void listFriendRequests()
          .then((rows) => setPendingRequestCount(rows.filter((row) => row.receiver_id === currentUserId && row.status === "pending").length))
          .catch(() => undefined);
      },
      onContactAccepted: (payload) => {
        const peer = payload.sender_id === currentUserId ? payload.peer_for_sender || payload.receiver : payload.peer_for_receiver || payload.sender;
        if (!peer) {
          void loadContactConversations();
          return;
        }
        upsertContactChat({
          userId: peer.id,
          name: peer.display_name,
          avatar: avatarFor(peer.display_name, peer.avatar_url),
          backendId: payload.chat_id || undefined,
          online: isUserOnline(peer.id) || peer.status === "online",
          preview: "You are now connected",
          time: "Now",
        });
        if (payload.chat_id) joinChatRoom(payload.chat_id);
        void listFriendRequests()
          .then((rows) => setPendingRequestCount(rows.filter((row) => row.receiver_id === currentUserId && row.status === "pending").length))
          .catch(() => undefined);
        notify(`Connected with ${peer.display_name}`);
      },
      onConversationCreated: (payload) => {
        if (payload.chat_id) joinChatRoom(payload.chat_id);
        void loadContactConversations();
      },
      onTypingStart: (payload) => {
        if (payload.chat_id === activeBackendChatRef.current && payload.user_id !== currentUserId) {
          setPeerTyping(true);
        }
      },
      onTypingStop: (payload) => {
        if (payload.chat_id === activeBackendChatRef.current) setPeerTyping(false);
      },
      onMessageDelivered: (payload) => {
        setMessages((current) => current.map((item) =>
          item.backendId && payload.message_ids.includes(item.backendId)
            ? { ...item, status: item.status === "seen" ? "seen" : "delivered" }
            : item
        ));
      },
      onMessageSeen: (payload) => {
        setMessages((current) => current.map((item) =>
          item.backendId && payload.message_ids.includes(item.backendId)
            ? { ...item, status: "seen" }
            : item
        ));
      },
      onProfileUpdated: (payload) => {
        if (payload.user_id === currentUserId) {
          if (payload.display_name) setProfileName(payload.display_name);
          if (payload.avatar_url) {
            const url = payload.avatar_url.startsWith("http") ? payload.avatar_url : `${API_URL}${payload.avatar_url}`;
            setProfileAvatar(url);
            localStorage.setItem("chatx-profile-avatar", url);
          }
          return;
        }
        setChatItems((items) => items.map((chat) => {
          if (chat.userId !== payload.user_id) return chat;
          const url = payload.avatar_url
            ? (payload.avatar_url.startsWith("http") ? payload.avatar_url : `${API_URL}${payload.avatar_url}`)
            : chat.avatar;
          return {
            ...chat,
            name: payload.display_name || chat.name,
            avatar: url,
          };
        }));
        setMatchedPeople((people) => people.map((person) => person.id === payload.user_id ? {
          ...person,
          name: payload.display_name || person.name,
          avatar: payload.avatar_url
            ? (payload.avatar_url.startsWith("http") ? payload.avatar_url : `${API_URL}${payload.avatar_url}`)
            : person.avatar,
        } : person));
      },
      onMessageNew: (payload) => {
        const preview = payload.content || "New message";
        const time = new Date(payload.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
        const mine = payload.sender_id === currentUserId;
        setChatItems((items) => {
          const exists = items.some((chat) => chat.backendId === payload.chat_id);
          if (!exists) {
            void loadContactConversations();
            return items;
          }
          return items.map((chat) => {
            if (chat.backendId !== payload.chat_id) return chat;
            return {
              ...chat,
              preview,
              time: "Now",
              unread: (!mine && activeBackendChatRef.current !== payload.chat_id)
                ? (chat.unread || 0) + 1
                : undefined,
            };
          });
        });
        if (!mine) {
          void markMessagesDelivered(payload.chat_id, [payload.id]).catch(() => undefined);
        }
        if (activeBackendChatRef.current === payload.chat_id && !mine) {
          scrollToLatestRef.current = true;
          setMessages((current) => {
            if (current.some((item) => item.backendId === payload.id)) return current;
            const attachment = attachmentOf(payload);
            return [...current, {
              id: Date.now(),
              backendId: payload.id,
              text: attachment.file || attachment.audioUrl ? undefined : (payload.content || undefined),
              sent: false,
              time,
              ...attachment,
            }];
          });
          void markMessagesSeen(payload.chat_id, [payload.id]).catch(() => undefined);
        }
      },
    });
    return stop;
  }, [enteredWebsite, currentUserId]);

  useEffect(() => {
    if (chatItems.length === 0) return;
    // A chat opened from Requests/Search is identified by peer, not by row id —
    // the id only exists once the list updater has run. Resolve it here.
    const wanted = pendingOpenRef.current;
    if (wanted) {
      // One attempt only: openDiscoveredChat always queues the row, so it is
      // present on this pass. Clearing either way keeps a stale request from
      // yanking the user back later.
      pendingOpenRef.current = null;
      const match = chatItems.find((chat) => sameContact(chat, wanted));
      if (match) {
        if (match.id !== activeChat) {
          setActiveChat(match.id);
          setMessages([]);
        }
        return;
      }
    }
    if (!chatItems.some((chat) => chat.id === activeChat)) {
      setActiveChat(chatItems[0].id);
    }
  }, [chatItems, activeChat]);

  const chatItemsRef = useRef(chatItems);
  chatItemsRef.current = chatItems;

  useEffect(() => {
    const chat = chatItemsRef.current.find((item) => item.id === activeChat);
    if (!chat) {
      activeBackendChatRef.current = null;
      return;
    }
    const selectedChat = chat;

    let cancelled = false;
    async function openChat() {
      let backendId = selectedChat.backendId;
      if (!backendId && selectedChat.userId && hasBackendSession()) {
        try {
          const created = await openDirectChat(selectedChat.userId);
          backendId = created.id;
          if (!cancelled) {
            setChatItems((items) => items.map((item) => item.id === selectedChat.id ? { ...item, backendId } : item));
          }
        } catch {
          if (!cancelled) setMessages([]);
          return;
        }
      }
      if (!backendId) {
        activeBackendChatRef.current = null;
        setMessages([]);
        return;
      }
      if (activeBackendChatRef.current && activeBackendChatRef.current !== backendId) {
        leaveChatRoom(activeBackendChatRef.current);
      }
      activeBackendChatRef.current = backendId;
      joinChatRoom(backendId);
      try {
        const rows = await listBackendMessages(backendId, 0, 100);
        if (cancelled) return;
        const mapped = [...rows].reverse().map((row, index) => {
          const attachment = attachmentOf(row);
          return {
            id: index + 1,
            backendId: row.id,
            text: attachment.file || attachment.audioUrl ? undefined : (row.content || undefined),
            sent: row.sender_id === currentUserId,
            status: (row.status as Message["status"]) || (row.seen_at ? "seen" : row.delivered_at ? "delivered" : "sent"),
            time: new Date(row.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
            ...attachment,
          };
        });
        setMessages(mapped);
        setPeerTyping(false);
        setChatItems((items) => items.map((item) => item.id === selectedChat.id ? { ...item, unread: undefined } : item));
        scrollToLatestRef.current = true;
        const incomingIds = rows.filter((row) => row.sender_id !== currentUserId).map((row) => row.id);
        if (incomingIds.length) {
          void markMessagesDelivered(backendId, incomingIds).catch(() => undefined);
          void markMessagesSeen(backendId, incomingIds).catch(() => undefined);
        }
      } catch {
        if (!cancelled) setMessages([]);
      }
    }
    void openChat();
    return () => { cancelled = true; };
  }, [activeChat, currentUserId]);

  useEffect(() => {
    if (activeNav !== "Chats" || !query.trim() || !hasBackendSession()) {
      setMatchedPeople([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void searchBackendUsers(query.trim(), 8)
        .then((results) => setMatchedPeople(results.map((user) => ({
          id: user.id,
          name: user.display_name,
          username: user.username,
          avatar: avatarFor(user.display_name, user.avatar_url),
          online: user.status === "online",
          relationship_status: user.relationship_status,
          request_id: user.request_id,
        }))))
        .catch(() => setMatchedPeople([]));
    }, 250);
    return () => window.clearTimeout(timer);
  }, [activeNav, query, peopleVersion]);

  useEffect(() => {
    const openGlobalSearch = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setActiveNav("Search");
        setMobilePanel(null);
      }
    };
    window.addEventListener("keydown",openGlobalSearch);
    return () => window.removeEventListener("keydown",openGlobalSearch);
  }, []);

  useEffect(() => {
    const element = chatListRef.current;
    if (!element) return;
    element.scrollTop = 0;
    savedChatScrollRef.current = 0;
    setChatRange({ start: 0, end: Math.ceil(element.clientHeight / CHAT_ROW_HEIGHT) + OVERSCAN });
  }, [filter, query]);

  useLayoutEffect(() => {
    const element = messageAreaRef.current;
    if (!element) return;

    if (restoreMessagesRef.current) {
      const { height, top } = restoreMessagesRef.current;
      element.scrollTop = top + (element.scrollHeight - height);
      restoreMessagesRef.current = null;
      loadingOlderRef.current = false;
      setLoadingOlder(false);
      return;
    }

    if (scrollToLatestRef.current) {
      const firstPosition = !initialPositionedRef.current;
      element.scrollTo({ top: element.scrollHeight, behavior: firstPosition ? "auto" : "smooth" });
      if (firstPosition) {
        initialPositionedRef.current = true;
        window.setTimeout(() => { canLoadOlderRef.current = true; }, 250);
      }
      scrollToLatestRef.current = false;
    }
  }, [messages]);

  useLayoutEffect(() => {
    const element = chatListRef.current;
    if (element) element.scrollTop = savedChatScrollRef.current;
  }, [activeChat]);

  function updateChatWindow(event: UIEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    savedChatScrollRef.current = element.scrollTop;
    const start = Math.max(0, Math.floor(element.scrollTop / CHAT_ROW_HEIGHT) - OVERSCAN);
    const end = Math.min(
      visibleChats.length,
      Math.ceil((element.scrollTop + element.clientHeight) / CHAT_ROW_HEIGHT) + OVERSCAN,
    );
    setChatRange((current) => current.start === start && current.end === end ? current : { start, end });
  }

  function updateMessageWindow(event: UIEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    const clean = chatSearchQuery.trim().toLowerCase();
    const total = clean
      ? messages.filter((item) => (item.text || item.file?.name || "").toLowerCase().includes(clean)).length
      : messages.length;
    const localTop = Math.max(0, element.scrollTop - MESSAGE_HEADER_HEIGHT);
    const start = Math.max(0, Math.floor(localTop / MESSAGE_ROW_HEIGHT) - OVERSCAN);
    const end = Math.min(
      total,
      Math.ceil((localTop + element.clientHeight) / MESSAGE_ROW_HEIGHT) + OVERSCAN,
    );
    setMessageRange((current) => current.start === start && current.end === end ? current : { start, end });

    if (element.scrollTop <= 20 && canLoadOlderRef.current && !loadingOlderRef.current) {
      loadingOlderRef.current = true;
      setLoadingOlder(true);
      restoreMessagesRef.current = { height: element.scrollHeight, top: element.scrollTop };
      const oldestId = messages[0]?.id ?? 1;
      const older = Array.from({ length: 24 }, (_, index): Message => ({
        id: oldestId - 24 + index,
        text: index % 4 === 0
          ? "Here is an earlier update from this conversation."
          : `Older message ${Math.abs(oldestId - 24 + index)}`,
        time: `${Math.max(1, 8 - Math.floor(index / 8))}:${String((index * 7) % 60).padStart(2, "0")} AM`,
        sent: index % 3 === 0,
      }));
      setMessages((current) => [...older, ...current]);
    }
  }

  function notify(text: string) {
    setToast(text);
    window.setTimeout(() => setToast(""), 1800);
  }

  function sectionPreview(chat: Chat) {
    if (activeNav === "Calls") return chat.online ? "Incoming call ? Today" : "Outgoing call ? Yesterday";
    if (activeNav === "Status") return chat.online ? "New status ? 12 minutes ago" : "Viewed update";
    return chat.preview;
  }

  function createSectionItem(event: FormEvent) {
    event.preventDefault();
    const label = createName.trim() || `New ${sectionNoun[activeNav]}`;
    if (activeNav === "Chats") {
      const nextId = Math.max(0, ...chatItems.map((item) => item.id), 0) + 1;
      setChatItems((items) => [{
        id: nextId,
        name: label,
        preview: "New conversation",
        time: "Now",
        avatar: `https://api.dicebear.com/9.x/initials/svg?seed=${encodeURIComponent(label)}`,
        online: true,
      }, ...items]);
      setActiveChat(nextId);
      setMessages([]);
    }
    notify(`${label} created`);
    setCreateName("");
    setCreateOpen(false);
  }

  async function appendTextMessage(text: string) {
    const clean = text.trim();
    if (!clean || !selected) return;
    const localId = Date.now();
    scrollToLatestRef.current = true;
    setMessages((current) => [...current, {
      id: localId, text: clean, sent: true, status: "sent",
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    }]);
    setChatItems((items) => items.map((chat) => chat.id === selected.id
      ? { ...chat, preview: clean, time: "Now" }
      : chat));

    let backendId = selected.backendId || activeBackendChatRef.current || undefined;
    if (!backendId && selected.userId) {
      try {
        const created = await openDirectChat(selected.userId);
        backendId = created.id;
        activeBackendChatRef.current = backendId;
        joinChatRoom(backendId);
        setChatItems((items) => items.map((chat) => chat.id === selected.id ? { ...chat, backendId } : chat));
      } catch (ensureError) {
        notify(ensureError instanceof Error ? ensureError.message : "Accept the contact request first to chat");
        return;
      }
    }
    if (!backendId) {
      notify("Accept the contact request first to chat");
      return;
    }
    if (typingTimerRef.current) {
      window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = null;
    }
    emitTypingStop(backendId);
    try {
      const saved = await sendBackendMessage(backendId, { content: clean, message_type: "text" });
      setMessages((current) => current.map((item) =>
        item.id === localId ? {
          ...item,
          backendId: saved.id,
          status: (saved.status as Message["status"]) || (saved.delivered_at ? "delivered" : "sent"),
        } : item
      ));
    } catch (sendError) {
      notify(sendError instanceof Error ? sendError.message : "Message could not be sent");
    }
  }

  function handleComposerChange(value: string) {
    setMessage(value);
    const chatId = selected?.backendId || activeBackendChatRef.current;
    if (!chatId) return;
    emitTypingStart(chatId);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      emitTypingStop(chatId);
      typingTimerRef.current = null;
    }, 1200);
  }

  function sendMessage(event: FormEvent) {
    event.preventDefault();
    void appendTextMessage(message);
    setMessage("");
  }

  function insertEmoji(emoji: string) {
    const input = messageInputRef.current;
    const start = input?.selectionStart ?? message.length;
    const end = input?.selectionEnd ?? start;
    const next = message.slice(0, start) + emoji + message.slice(end);
    setMessage(next);
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(start + emoji.length, start + emoji.length);
    });
  }

  function addReaction(messageId: number, emoji: string) {
    setReactions((current) => ({
      ...current,
      [messageId]: {
        ...(current[messageId] ?? {}),
        [emoji]: ((current[messageId] ?? {})[emoji] ?? 0) + 1,
      },
    }));
    setReactionTarget(null);
    setFullReactionTarget(null);
    const backendMessageId = messages.find((item) => item.id === messageId)?.backendId;
    if (backendMessageId) {
      void addBackendReaction(backendMessageId,emoji)
        .catch((reactionError) => notify(reactionError instanceof Error ? reactionError.message : "Reaction could not be saved"));
    }
  }

  function startLongPress(messageId: number) {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    longPressTriggeredRef.current = false;
    longPressRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      setReactionTarget(null);
      setFullReactionTarget(messageId);
    }, 550);
  }

  function cancelLongPress() {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    longPressRef.current = null;
  }

  function openQuickReactions(messageId: number) {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    setReactionTarget((current) => current === messageId ? null : messageId);
  }

  function chooseAttachment(action: AttachmentAction) {
    attachmentActionRef.current = action;
    setAttachmentOpen(false);
    if (["document", "media", "camera", "audio"].includes(action)) {
      const input = fileInputRef.current;
      if (!input) return;
      input.accept = action === "document" ? ".pdf,.doc,.docx,.txt,.zip" :
        action === "audio" ? "audio/*" : "image/*,video/*";
      if (action === "camera") input.setAttribute("capture", "environment");
      else input.removeAttribute("capture");
      input.click();
      return;
    }
    if (action === "contact") appendTextMessage("?? Contact shared");
    if (action === "poll") {
      const question = window.prompt("Enter your poll question");
      if (question) appendTextMessage(`?? Poll: ${question}`);
    }
    if (action === "event") {
      const eventName = window.prompt("Enter event name and date");
      if (eventName) appendTextMessage(`?? Event: ${eventName}`);
    }
    if (action === "sticker") appendTextMessage("? New sticker");
  }

  async function uploadAttachment(file?: File) {
    if (!file) return;
    const category = file.type.startsWith("image/") ? "image" :
      file.type.startsWith("video/") ? "video" :
      file.type.startsWith("audio/") ? "audio" : "document";
    const localId = Date.now();
    const sizeLabel = `${(file.size / 1024 / 1024).toFixed(1)} MB · ${attachmentActionRef.current}`;
    // Preview straight from the picked file so a photo appears as a photo while
    // the upload is still in flight.
    const localPreview = category === "image" || category === "video"
      ? URL.createObjectURL(file)
      : undefined;
    scrollToLatestRef.current = true;
    setMessages((current) => [...current, {
      id:localId,
      sent: true,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      ...(category === "audio"
        ? { audioUrl: URL.createObjectURL(file) }
        : { file: { name: file.name, size: sizeLabel, url: localPreview, kind: category } }),
    }]);
    if (selected?.backendId) {
      try {
        const upload = await uploadBackendFile(file,category);
        const saved = await sendBackendMessage(selected.backendId, {
          content:file.name,
          message_type:category,
          file_url:upload.url,
        });
        const hosted = resolveMediaUrl(upload.url) ?? undefined;
        setMessages((current) => current.map((item) => {
          if (item.id !== localId) return item;
          if (localPreview) URL.revokeObjectURL(localPreview);
          return {
            ...item,
            backendId: saved.id,
            status: "sent" as const,
            ...(category === "audio"
              ? { audioUrl: hosted }
              : { file: { name: file.name, size: sizeLabel, url: hosted, kind: category } }),
          };
        }));
      } catch (uploadError) {
        notify(uploadError instanceof Error ? uploadError.message : "Attachment upload failed");
      }
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function clearVoiceTimer() {
    if (voiceTimerRef.current) {
      window.clearInterval(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
  }

  function stopMediaTracks() {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
  }

  function discardVoiceNote() {
    clearVoiceTimer();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      try { mediaRecorderRef.current.stop(); } catch { /* ignore */ }
    }
    mediaRecorderRef.current = null;
    stopMediaTracks();
    voiceChunksRef.current = [];
    voiceBlobRef.current = null;
    if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
    setVoicePreviewUrl(null);
    setVoiceSeconds(0);
    setVoicePhase("idle");
    setVoiceDictating(false);
    setVoiceSending(false);
  }

  function formatVoiceClock(total: number) {
    const minutes = Math.floor(total / 60).toString().padStart(2, "0");
    const seconds = (total % 60).toString().padStart(2, "0");
    return `${minutes}:${seconds}`;
  }

  async function startVoiceMessage() {
    if (voicePhase === "recording") {
      mediaRecorderRef.current?.stop();
      return;
    }
    if (voicePhase === "preview") return;
    if (!selected) return notify("Select a chat first");
    if (!navigator.mediaDevices?.getUserMedia) {
      return notify("Microphone is not supported in this browser");
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : "";
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      voiceChunksRef.current = [];
      voiceBlobRef.current = null;
      if (voicePreviewUrl) URL.revokeObjectURL(voicePreviewUrl);
      setVoicePreviewUrl(null);
      setVoiceSeconds(0);
      setVoicePhase("recording");
      setVoiceDictating(true);

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) voiceChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        clearVoiceTimer();
        stopMediaTracks();
        const blob = new Blob(voiceChunksRef.current, { type: recorder.mimeType || "audio/webm" });
        voiceBlobRef.current = blob;
        const url = URL.createObjectURL(blob);
        setVoicePreviewUrl(url);
        setVoicePhase("preview");
        setVoiceDictating(false);
        mediaRecorderRef.current = null;
      };
      recorder.start(200);
      voiceTimerRef.current = window.setInterval(() => {
        setVoiceSeconds((value) => value + 1);
      }, 1000);
    } catch {
      discardVoiceNote();
      notify("Microphone permission is required to record");
    }
  }

  async function sendVoiceNote() {
    if (!selected || !voiceBlobRef.current || voiceSending) return;
    setVoiceSending(true);
    const blob = voiceBlobRef.current;
    const extension = blob.type.includes("ogg") ? "ogg" : blob.type.includes("mp4") ? "m4a" : "webm";
    const file = new File([blob], `voice-note-${Date.now()}.${extension}`, { type: blob.type || "audio/webm" });
    const durationLabel = formatVoiceClock(voiceSeconds || 1);
    const localId = Date.now();
    const localUrl = voicePreviewUrl;
    scrollToLatestRef.current = true;
    setMessages((current) => [...current, {
      id: localId,
      sent: true,
      status: "sent",
      text: "Voice message",
      audioUrl: localUrl || undefined,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      file: { name: "Voice message", size: durationLabel },
    }]);
    setChatItems((items) => items.map((chat) => chat.id === selected.id
      ? { ...chat, preview: "Voice message", time: "Now" }
      : chat));

    try {
      let backendId = selected.backendId || activeBackendChatRef.current || undefined;
      if (!backendId && selected.userId) {
        const created = await openDirectChat(selected.userId);
        backendId = created.id;
        activeBackendChatRef.current = backendId;
        joinChatRoom(backendId);
        setChatItems((items) => items.map((chat) => chat.id === selected.id ? { ...chat, backendId } : chat));
      }
      if (!backendId) throw new Error("Accept the contact request first to chat");
      const upload = await uploadBackendFile(file, "audio");
      const fileUrl = upload.url.startsWith("http") ? upload.url : upload.url;
      const saved = await sendBackendMessage(backendId, {
        content: "Voice message",
        message_type: "audio",
        file_url: fileUrl,
      });
      setMessages((current) => current.map((item) => item.id === localId ? {
        ...item,
        backendId: saved.id,
        audioUrl: `${API_URL}${saved.file_url || fileUrl}`,
        status: (saved.status as Message["status"]) || "sent",
      } : item));
      discardVoiceNote();
    } catch (error) {
      setVoiceSending(false);
      notify(error instanceof Error ? error.message : "Voice message could not be sent");
    }
  }

  function handleStatusReply(userName: string, replyMessage: string) {
    const chat = chatItems.find((item) => item.name === userName);
    if (chat) setActiveChat(chat.id);
    appendTextMessage(replyMessage);
    setActiveNav("Chats");
    notify(`Reply sent to ${userName}`);
  }

  function setWebsiteTheme(next: "dark" | "light") {
    localStorage.setItem("chatx-theme",next);
    setTheme(next);
  }

  function callStatusLabel(record: CallRecord) {
    if (record.status === "missed") return "Missed call";
    if (record.status === "declined") return "Declined call";
    return record.direction === "incoming" ? "Incoming call" : "Outgoing call";
  }

  function callDurationLabel(seconds: number) {
    if (!seconds) return "No answer";
    const minutes = Math.floor(seconds / 60);
    const remainder = seconds % 60;
    return `${minutes}:${remainder.toString().padStart(2, "0")}`;
  }

  function enterWebsite(user: BackendUser, prefs?: OnboardingPrefs) {
    localStorage.setItem("chatx-profile-name", user.display_name);
    // Store it resolved: the raw value is a site-relative upload path that
    // breaks when read back and rendered directly.
    localStorage.setItem("chatx-profile-avatar", user.avatar_url ? avatarFor(user.display_name, user.avatar_url) : profileAvatar);
    localStorage.setItem("chatx-profile-username", user.username);
    localStorage.setItem("chatx-profile-email", user.email);
    setCurrentUserId(user.id);
    setProfileName(user.display_name);
    if (prefs?.theme) setTheme(prefs.theme);
    if (prefs?.accent) setAccent(prefs.accent);
    if (prefs?.photo) {
      setProfileAvatar(prefs.photo);
      localStorage.setItem("chatx-profile-avatar", prefs.photo);
    } else if (user.avatar_url) {
      const url = user.avatar_url.startsWith("http") ? user.avatar_url : `${API_URL}${user.avatar_url}`;
      setProfileAvatar(url);
      localStorage.setItem("chatx-profile-avatar", url);
    }
    setOnboardingUser(null);
    setChatItems([]);
    setMessages([]);
    setActiveChat(0);
    setActiveNav("Chats");
    setEnteredWebsite(true);
    void loadContactConversations();
  }

  function startOnboarding(user: BackendUser) {
    localStorage.setItem("chatx-profile-name", user.display_name);
    localStorage.setItem("chatx-profile-username", user.username);
    localStorage.setItem("chatx-profile-email", user.email);
    setCurrentUserId(user.id);
    setProfileName(user.display_name);
    setOnboardingUser(user);
  }

  function logout() {
    discardVoiceNote();
    voiceRecognitionRef.current?.stop();
    disconnectRealtime();
    void logoutBackend();
    setCurrentUserId(null);
    setMobilePanel(null);
    setChatItems([]);
    setMessages([]);
    setActiveChat(0);
    setPendingRequestCount(0);
    setMatchedPeople([]);
    setOnboardingUser(null);
    setEnteredWebsite(false);
  }

  function dataUrlToFile(dataUrl: string, filename: string) {
    const [header, data] = dataUrl.split(",");
    const mime = /data:(.*?);/.exec(header)?.[1] || "image/jpeg";
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return new File([bytes], filename, { type: mime });
  }

  async function saveProfile(profile: { name: string; avatar: string }) {
    const cleanName = profile.name.trim() || "ChatX User";
    setProfileName(cleanName);
    setProfileAvatar(profile.avatar);
    localStorage.setItem("chatx-profile-name", cleanName);
    localStorage.setItem("chatx-profile-avatar", profile.avatar);

    if (!hasBackendSession()) {
      notify("Profile updated");
      return;
    }

    try {
      let avatarUrl = profile.avatar;
      if (profile.avatar.startsWith("data:")) {
        const file = dataUrlToFile(profile.avatar, `avatar-${Date.now()}.jpg`);
        const upload = await uploadBackendFile(file, "image");
        avatarUrl = upload.url.startsWith("http") ? upload.url : upload.url;
      } else if (avatarUrl.startsWith("http://") || avatarUrl.startsWith("https://")) {
        // keep absolute
      } else if (avatarUrl.startsWith("/")) {
        avatarUrl = avatarUrl;
      }

      await updateCurrentUser({ display_name: cleanName });
      const updated = await updateAvatar(avatarUrl.startsWith("http") ? avatarUrl : avatarUrl);
      const storedAvatar = updated.avatar_url || avatarUrl;
      const finalAvatar = storedAvatar.startsWith("http") ? storedAvatar : `${API_URL}${storedAvatar}`;
      setProfileName(updated.display_name || cleanName);
      setProfileAvatar(finalAvatar);
      localStorage.setItem("chatx-profile-name", updated.display_name || cleanName);
      localStorage.setItem("chatx-profile-avatar", finalAvatar);
      emitProfileUpdate({
        display_name: updated.display_name || cleanName,
        avatar_url: storedAvatar.startsWith("http") ? storedAvatar : storedAvatar,
      });
      notify("Profile photo updated everywhere");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Could not sync profile to server");
    }
  }

  function openDiscoveredChat(chat: { name: string; avatar: string; online?: boolean; backendId?: string; userId?: string }) {
    // Match and insert inside the updater. Reading `chatItems` from the render
    // closure meant that accepting a request — where the contact:accepted socket
    // event adds the same contact at the same moment — missed the row that had
    // just landed and appended a second copy of the same person.
    setChatItems((items) => {
      const existing = items.find((item) => sameContact(item, chat));
      if (existing) {
        return items.map((item) => item.id === existing.id ? {
          ...item,
          backendId: chat.backendId || item.backendId,
          userId: chat.userId || item.userId,
          // Keep whichever avatar actually resolves: the caller may only hold
          // the placeholder while the list already has the real photo.
          avatar: isPlaceholderAvatar(chat.avatar) ? item.avatar : chat.avatar,
          online: chat.online ?? item.online,
        } : item);
      }
      const nextId = Math.max(0, ...items.map((item) => item.id), 0) + 1;
      return [{
        id: nextId,
        name: chat.name,
        avatar: chat.avatar,
        online: chat.online,
        backendId: chat.backendId,
        userId: chat.userId,
        preview: "Tap to message",
        time: "Now",
      }, ...items];
    });
    // The row's id is only known once that updater runs, so record what to open
    // and let the reconciliation effect below select it.
    pendingOpenRef.current = { userId: chat.userId, backendId: chat.backendId, name: chat.name };
    setChatMenuOpen(false);
    setActiveNav("Chats");
    setMobilePanel(null);
    notify(`Chat with ${chat.name} opened`);
  }

  function deleteActiveChat() {
    if (!selected) return;
    const target = selected;
    setChatMenuOpen(false);
    if (!window.confirm(`Delete chat with ${target.name}?`)) return;
    const remaining = chatItems.filter((chat) => chat.id !== target.id);
    setChatItems(remaining);
    setMessages([]);
    setSelectMode(false);
    setSelectedMessageIds([]);
    setChatSearchOpen(false);
    setContactInfoOpen(false);
    if (target.backendId) {
      void deleteBackendChat(target.backendId).catch(() => undefined);
    }
    if (remaining.length === 0) {
      setActiveChat(0);
      notify("Chat deleted");
      return;
    }
    setActiveChat(remaining[0].id);
    notify(`${target.name} deleted`);
  }

  function clearActiveChat() {
    if (!selected) return;
    setChatMenuOpen(false);
    if (!window.confirm(`Clear all messages with ${selected.name}?`)) return;
    setMessages([]);
    setSelectMode(false);
    setSelectedMessageIds([]);
    setChatItems((items) => items.map((chat) => chat.id === selected.id
      ? { ...chat, preview: "No messages yet", time: "Now" }
      : chat));
    notify("Chat cleared");
  }

  function closeActiveChat() {
    setChatMenuOpen(false);
    setContactInfoOpen(false);
    setChatSearchOpen(false);
    setSelectMode(false);
    setSelectedMessageIds([]);
    setDisappearOpen(false);
    setActiveChat(0);
    setMessages([]);
    notify("Chat closed");
  }

  function toggleFavourite() {
    if (!selected) return;
    setChatMenuOpen(false);
    const next = !selected.favourite;
    setChatItems((items) => items.map((chat) => chat.id === selected.id ? { ...chat, favourite: next } : chat));
    notify(next ? "Added to favourites" : "Removed from favourites");
  }

  function addChatToList(listName: string) {
    if (!selected) return;
    setListsMenuOpen(false);
    setChatMenuOpen(false);
    setChatItems((items) => items.map((chat) => {
      if (chat.id !== selected.id) return chat;
      const lists = Array.from(new Set([...(chat.lists || []), listName]));
      return { ...chat, lists };
    }));
    notify(`Added to ${listName}`);
  }

  function setDisappearing(mode: Chat["disappearing"]) {
    if (!selected) return;
    setDisappearOpen(false);
    setChatMenuOpen(false);
    setChatItems((items) => items.map((chat) => chat.id === selected.id ? { ...chat, disappearing: mode } : chat));
    const label = mode === "off" ? "Off" : mode === "24h" ? "24 hours" : mode === "7d" ? "7 days" : "90 days";
    notify(`Disappearing messages: ${label}`);
  }

  async function sendCallLink() {
    if (!selected) return;
    setChatMenuOpen(false);
    const link = `${typeof window !== "undefined" ? window.location.origin : "https://chatx.app"}/call/${selected.userId || selected.id}`;
    try {
      await navigator.clipboard.writeText(link);
    } catch {
      // Clipboard may be blocked; still send the message.
    }
    await appendTextMessage(`Join my ChatX call: ${link}`);
    notify("Call link sent");
  }

  function startGroupCall() {
    if (!selected) return;
    setChatMenuOpen(false);
    setCallRequest({ id: selected.id, userId: selected.userId, name: selected.name, avatar: selected.avatar });
    notify("Starting group call");
  }

  function openChatSearch() {
    setChatMenuOpen(false);
    setChatSearchOpen(true);
    setSelectMode(false);
  }

  function openSelectMessages() {
    setChatMenuOpen(false);
    setSelectMode(true);
    setSelectedMessageIds([]);
    setChatSearchOpen(false);
  }

  function toggleSelectMessage(id: number) {
    setSelectedMessageIds((current) => current.includes(id)
      ? current.filter((item) => item !== id)
      : [...current, id]);
  }

  function deleteSelectedMessages() {
    if (!selectedMessageIds.length) return;
    setMessages((current) => current.filter((item) => !selectedMessageIds.includes(item.id)));
    setSelectedMessageIds([]);
    setSelectMode(false);
    notify("Selected messages deleted");
  }

  function deleteAllChats() {
    if (chatItems.length === 0) {
      notify("No chats to delete");
      return;
    }
    if (!window.confirm("Delete all chats? This cannot be undone.")) return;
    setChatItems([]);
    setMessages([]);
    setChatMenuOpen(false);
    setActiveChat(0);
    notify("All chats deleted");
  }

  useEffect(() => {
    if (!chatMenuOpen && !listsMenuOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (!chatMenuRef.current?.contains(event.target as Node)) {
        setChatMenuOpen(false);
        setListsMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [chatMenuOpen, listsMenuOpen]);

  const visibleMessages = useMemo(() => {
    const clean = chatSearchQuery.trim().toLowerCase();
    if (!clean) return messages;
    return messages.filter((item) => (item.text || item.file?.name || "").toLowerCase().includes(clean));
  }, [messages, chatSearchQuery]);

  function handlePeopleSearchClick(user: {
    id: string; name: string; avatar: string; online?: boolean;
    relationship_status: string; request_id?: string | null;
  }) {
    const existingChat = chatItems.find((item) => item.name === user.name);
    if (existingChat) {
      setActiveChat(existingChat.id);
      setQuery("");
      setMobilePanel(null);
      return;
    }
    if (user.relationship_status === "friends") {
      openDiscoveredChat({ name: user.name, avatar: user.avatar, online: user.online, userId: user.id });
      setQuery("");
      return;
    }
    if (user.relationship_status === "pending_outgoing") {
      setActiveNav("Requests");
      setQuery("");
      notify("Request already sent");
      return;
    }
    if (user.relationship_status === "pending_incoming" && user.request_id) {
      void acceptFriendRequest(user.request_id)
        .then((accepted) => {
          openDiscoveredChat({
            name: user.name,
            avatar: user.avatar,
            online: user.online,
            backendId: accepted.chat_id ?? undefined,
            userId: user.id,
          });
          setPeopleVersion((version) => version + 1);
          setQuery("");
        })
        .catch((error) => notify(error instanceof Error ? error.message : "Could not accept"));
      return;
    }
    void sendFriendRequest(user.id)
      .then(() => {
        setPeopleVersion((version) => version + 1);
        setActiveNav("Requests");
        setQuery("");
        notify(`Chat request sent to ${user.name}`);
      })
      .catch((error) => notify(error instanceof Error ? error.message : "Could not send request"));
  }

  function applyVisualSettings(settings: {
    theme: "light" | "dark" | "system";
    accent: string;
    wallpaper: string;
    fontSize: number;
    reduceMotion: boolean;
    highContrast: boolean;
  }) {
    const resolvedTheme = settings.theme === "system"
      ? window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"
      : settings.theme;
    setTheme(resolvedTheme);
    setAccent(settings.accent);
    setWallpaper(settings.wallpaper);
    setReduceMotion(settings.reduceMotion);
    setHighContrast(settings.highContrast);
    localStorage.setItem("chatx-theme", resolvedTheme);
  }

  if (onboardingUser) {
    return (
      <OnboardingFlow
        user={onboardingUser}
        onComplete={(user, prefs) => enterWebsite(user, prefs)}
      />
    );
  }

  if (!enteredWebsite) {
    return <EntryScreen onEnter={enterWebsite} onSignup={startOnboarding} />;
  }

  const siteStyle = {
    "--chat-accent": accent,
    "--chat-wallpaper": wallpaper ? `url("${wallpaper}")` : "none",
  } as CSSProperties;

  return (
    <main
      className={`site ${theme === "light" ? "light-theme" : ""} ${wallpaper ? "has-wallpaper" : ""} ${reduceMotion ? "reduce-motion" : ""} ${highContrast ? "high-contrast" : ""}`}
      style={siteStyle}
    >
      <div className="orb orb-one" />
      <div className="orb orb-two" />
      <div className="orb orb-three" />
      <section className="chat-app">
        <aside className={`rail premium-scroll ${mobilePanel === "nav" ? "mobile-open" : ""}`}>
          <button className="mobile-x" onClick={() => setMobilePanel(null)} aria-label="Close"><X /></button>
          <div className="logo"><BrandMark size={34} /><span>Chat<b>X</b></span></div>
          <i className="rail-divider" />
          <nav className="rail-nav">
            {/* The label stays in the DOM: it is the accessible name, the hover
                tooltip, and the visible text once the rail opens as a drawer on
                mobile. Only the collapsed desktop rail hides it. */}
            {nav.map(([label, Icon]) => (
              <button
                key={label}
                className={`${activeNav === label ? "active" : ""} ${label === "ChatX AI" ? "ai-nav-item" : ""}`}
                onClick={() => { setActiveNav(label); setMobilePanel(null); notify(`${label} opened`); }}
                title={label}
                aria-label={label}
                aria-current={activeNav === label ? "page" : undefined}
              >
                <Icon size={19} /><span>{label}</span>
                {label === "Status" && <i className="status-dot" />}
                {label === "Requests" && pendingRequestCount > 0 && <b className="request-badge">{pendingRequestCount}</b>}
              </button>
            ))}
          </nav>
          <i className="rail-divider bottom" />
          <div className="theme-switch" aria-label="Website color theme">
            <button className={theme === "light" ? "active" : ""} onClick={() => setWebsiteTheme("light")} title="Light theme" aria-label="Light theme"><Sun /><span>Light</span></button>
            <button className={theme === "dark" ? "active" : ""} onClick={() => setWebsiteTheme("dark")} title="Dark theme" aria-label="Dark theme"><Moon /><span>Dark</span></button>
          </div>
          <div className="my-profile">
            <div className="avatar-wrap">
              <img src={profileAvatar} alt={profileName} />
              <i />
            </div>
            <div><strong>{profileName}</strong><span>Online</span></div>
            <button className="profile-logout" onClick={logout} title="Log out" aria-label="Log out"><LogOut size={17} /></button>
          </div>
        </aside>

        {activeNav === "Search" ? (
          <SearchPage
            onOpenMenu={() => setMobilePanel("nav")}
            onOpenChat={openDiscoveredChat}
            onOpenRequests={() => setActiveNav("Requests")}
            onAcceptedFriend={openDiscoveredChat}
          />
        ) : activeNav === "Requests" ? (
          <RequestsPage
            onOpenMenu={() => setMobilePanel("nav")}
            onOpenChat={openDiscoveredChat}
            currentUserId={currentUserId}
            onRequestsChanged={setPendingRequestCount}
          />
        ) : activeNav === "Status" ? (
          <StatusPage
            currentUser={{ id: currentUserId, name: profileName, avatar: profileAvatar }}
            onReply={handleStatusReply}
          />
        ) : activeNav === "ChatX AI" ? (
          <AiPage currentUser={{ name:profileName, avatar:profileAvatar }} />
        ) : activeNav === "Profile" ? (
          <ProfilePage
            name={profileName}
            avatar={profileAvatar}
            onOpenMenu={() => setMobilePanel("nav")}
            onSave={saveProfile}
          />
        ) : activeNav === "Settings" ? (
          <ProfileSettings
            name={profileName}
            avatar={profileAvatar}
            onOpenMenu={() => setMobilePanel("nav")}
            onSave={saveProfile}
            onApplyVisual={applyVisualSettings}
          />
        ) : (<>
        <section className={`chat-list-panel ${mobilePanel === "chats" ? "mobile-open" : ""}`}>
          <header className="list-title">
            <button className="mobile-x" onClick={() => setMobilePanel(null)} aria-label="Close"><X /></button>
            <h1>{panelTitle}</h1>
            <div className="list-title-actions">
              {activeNav === "Chats" && chatItems.length > 0 && (
                <button className="compose danger" onClick={deleteAllChats} aria-label="Delete all chats" title="Delete all chats">
                  <Trash2 size={17} />
                </button>
              )}
              <button className="compose" onClick={() => setCreateOpen(true)} aria-label={`Add to ${panelTitle}`}><Plus size={19} /></button>
            </div>
          </header>
          <label className="search">
            <Search size={16} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={activeNav === "Chats" ? "Search chats or people?" : `Search ${panelTitle.toLowerCase()}`}
            />
          </label>
          {activeNav === "Chats" && <div className="filters">
            {["All", "Unread", "Favorites", "Groups"].map((item) => (
              <button key={item} className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>{item}</button>
            ))}
          </div>}
          <div
            className="chat-rows premium-scroll"
            ref={chatListRef}
            onScroll={updateChatWindow}
            tabIndex={0}
            aria-label="Chat list"
          >
            {activeNav === "Calls" ? (
              <div className="call-history-list">
                {callHistory.length === 0 && <div className="empty-calls"><Phone />No calls yet<br /><small>Start a voice call from any conversation.</small></div>}
                {callHistory.map((record) => {
                  const HistoryIcon = record.status === "missed" ? PhoneMissed : record.direction === "incoming" ? PhoneIncoming : PhoneOutgoing;
                  return (
                    <button className="call-history-row" key={record.id} onClick={() => {
                      const chat = chatItems.find((item) => item.name === record.userName);
                      if (chat) { setActiveChat(chat.id); setActiveNav("Chats"); }
                    }}>
                      <img src={record.avatar} alt="" />
                      <div><strong>{record.userName}</strong><span className={record.status === "missed" ? "missed" : ""}><HistoryIcon />{callStatusLabel(record)}</span></div>
                      <time>{new Date(record.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })}<small>{callDurationLabel(record.duration)}</small></time>
                    </button>
                  );
                })}
              </div>
            ) : (
              <>
                {matchedPeople.length > 0 && (
                  <div className="people-search-results">
                    <div className="people-search-label"><UserPlus size={14} /> People</div>
                    {matchedPeople.map((user) => {
                      const label = user.relationship_status === "pending_outgoing" ? "Pending"
                        : user.relationship_status === "pending_incoming" ? "Accept"
                          : user.relationship_status === "friends" ? "Message"
                            : "Request";
                      return (
                        <button className="people-search-row" key={user.id} type="button" onClick={() => handlePeopleSearchClick(user)}>
                          <img src={user.avatar} alt="" />
                          <div>
                            <strong>{user.name}</strong>
                            <span>@{user.username}</span>
                          </div>
                          <b>{label}</b>
                        </button>
                      );
                    })}
                  </div>
                )}
                {visibleChats.length === 0 ? (
                  <div className="empty-chats">
                    <MessageCircle />
                    <strong>{query.trim() ? (matchedPeople.length ? "No matching chats" : "No people found") : "No contacts yet"}</strong>
                    <small>
                      {query.trim()
                        ? (matchedPeople.length ? "Tap a person above to send a request or open chat." : "That name has no account yet. They must Create Account first.")
                        : "Search real users in Search or Requests, send a contact request, and accept to start chatting."}
                    </small>
                  </div>
                ) : (
                  <div className="chat-virtual-canvas" style={{ height: visibleChats.length * CHAT_ROW_HEIGHT }}>
                    {visibleChats.slice(chatRange.start, chatRange.end).map((chat, visibleIndex) => (
                      <button
                        key={chat.backendId || chat.userId || `chat-${chat.id}`}
                        className={`chat-row ${activeChat === chat.id ? "active" : ""}`}
                        onClick={() => { setActiveChat(chat.id); setMobilePanel(null); setChatMenuOpen(false); }}
                        style={{ top: (chatRange.start + visibleIndex) * CHAT_ROW_HEIGHT }}
                      >
                        <div className="avatar-wrap"><img src={chat.avatar} alt="" />{chat.online && <i />}</div>
                        <div className="chat-copy">
                          <div><strong>{chat.name}</strong><time>{chat.time}</time></div>
                          <div><span>{sectionPreview(chat)}</span>{chat.unread && <b>{chat.unread}</b>}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        <section className="conversation">
          {!selected ? (
            <div className="conversation-empty">
              <MessageCircle />
              <h2>No conversation selected</h2>
              <p>Accept a chat request or search for someone to start chatting.</p>
              <button type="button" onClick={() => setActiveNav("Requests")}>Open Requests</button>
            </div>
          ) : (<>
          <header className="conversation-head">
            <button className="mobile-control" onClick={() => setMobilePanel("nav")} aria-label="Open menu"><Menu /></button>
            <button className="mobile-control" onClick={() => setMobilePanel("chats")} aria-label="Open chats"><MessageCircle /></button>
            <button
              className="conversation-peer"
              onClick={() => setContactInfoOpen(true)}
              title={`View ${selected.name}'s profile`}
              aria-label={`View ${selected.name}'s profile`}
            >
              <img src={selected.avatar} alt="" />
              <div>
                <strong>{selected.name}</strong>
                <span>{peerTyping ? "typing..." : selected.online ? "Online" : "Offline"}</span>
              </div>
            </button>
            <div className="head-actions">
              <button onClick={() => {
                if (!selected.userId) {
                  notify("This chat has no contact to call.");
                  return;
                }
                setCallRequest({ id: selected.id, userId: selected.userId, name: selected.name, avatar: selected.avatar, video: true });
              }} title="Start video call" aria-label="Video call"><Video /></button>
              <button onClick={() => {
                if (!selected.userId) {
                  notify("This chat has no contact to call.");
                  return;
                }
                setCallRequest({ id: selected.id, userId: selected.userId, name: selected.name, avatar: selected.avatar });
              }} title="Start voice call" aria-label="Voice call"><Phone /></button>
              <button onClick={openChatSearch} aria-label="Search in chat"><Search /></button>
              <div className="chat-more-wrap" ref={chatMenuRef}>
                <button onClick={() => { setChatMenuOpen((open) => !open); setListsMenuOpen(false); }} aria-label="More options" aria-expanded={chatMenuOpen}><MoreVertical /></button>
                {chatMenuOpen && (
                  <div className="chat-more-menu wa-menu" role="menu">
                    <button type="button" role="menuitem" onClick={() => { setChatMenuOpen(false); setContactInfoOpen(true); }}><Info /> Contact info</button>
                    <button type="button" role="menuitem" onClick={openChatSearch}><Search /> Search</button>
                    <button type="button" role="menuitem" onClick={openSelectMessages}><SquareCheck /> Select messages</button>
                    <button type="button" role="menuitem" onClick={() => { setChatMenuOpen(false); setDisappearOpen(true); }}><Timer /> Disappearing messages</button>
                    <button type="button" role="menuitem" onClick={toggleFavourite}><Heart /> {selected.favourite ? "Remove from favourites" : "Add to favourites"}</button>
                    <div className="wa-menu-item-wrap">
                      <button type="button" role="menuitem" className="has-submenu" onClick={() => setListsMenuOpen((open) => !open)}>
                        <ListPlus /> Add to list <span className="wa-chevron">&rsaquo;</span>
                      </button>
                      {listsMenuOpen && (
                        <div className="wa-submenu" role="menu">
                          <button type="button" role="menuitem" onClick={() => addChatToList("Favourites")}>Favourites</button>
                          <button type="button" role="menuitem" onClick={() => addChatToList("Family")}>Family</button>
                          <button type="button" role="menuitem" onClick={() => addChatToList("Work")}>Work</button>
                          <button type="button" role="menuitem" onClick={() => addChatToList("Custom")}>Custom</button>
                        </div>
                      )}
                    </div>
                    <button type="button" role="menuitem" onClick={closeActiveChat}><XCircle /> Close chat</button>
                    <div className="wa-menu-divider" />
                    <button type="button" role="menuitem" onClick={() => void sendCallLink()}><Link2 /> Send call link</button>
                    <button type="button" role="menuitem" onClick={startGroupCall}><UserRoundPlus /> New group call</button>
                    <div className="wa-menu-divider" />
                    <button type="button" role="menuitem" onClick={clearActiveChat}><MinusCircle /> Clear chat</button>
                    <button type="button" role="menuitem" className="danger" onClick={deleteActiveChat}><Trash2 /> Delete chat</button>
                  </div>
                )}
              </div>
            </div>
          </header>

          {chatSearchOpen && (
            <div className="chat-inline-search">
              <Search />
              <input
                autoFocus
                value={chatSearchQuery}
                onChange={(event) => setChatSearchQuery(event.target.value)}
                placeholder="Search messages..."
                aria-label="Search messages"
              />
              <button type="button" onClick={() => { setChatSearchOpen(false); setChatSearchQuery(""); }} aria-label="Close search"><X /></button>
            </div>
          )}

          {selectMode && (
            <div className="chat-select-bar">
              <button type="button" onClick={() => { setSelectMode(false); setSelectedMessageIds([]); }}>Cancel</button>
              <strong>{selectedMessageIds.length} selected</strong>
              <button type="button" className="danger" disabled={!selectedMessageIds.length} onClick={deleteSelectedMessages}><Trash2 /> Delete</button>
            </div>
          )}

          {contactInfoOpen && (
            <div className="contact-info-sheet" role="dialog" aria-label="Contact info">
              <button className="contact-info-close" type="button" onClick={() => setContactInfoOpen(false)} aria-label="Close"><X /></button>
              <img src={selected.avatar} alt="" />
              <h2>{selected.name}</h2>
              <p>{selected.online ? "Online" : "Offline"}</p>
              {selected.userId && <small>ID ? {selected.userId.slice(0, 8)}...</small>}
              <div className="contact-info-actions">
                <button type="button" onClick={() => {
                  if (!selected.userId) {
                    notify("This chat has no contact to call.");
                    return;
                  }
                  setContactInfoOpen(false);
                  setCallRequest({ id: selected.id, userId: selected.userId, name: selected.name, avatar: selected.avatar });
                }}><Phone /> Call</button>
                <button type="button" onClick={() => {
                  if (!selected.userId) {
                    notify("This chat has no contact to call.");
                    return;
                  }
                  setContactInfoOpen(false);
                  setCallRequest({ id: selected.id, userId: selected.userId, name: selected.name, avatar: selected.avatar, video: true });
                }}><Video /> Video</button>
                <button type="button" onClick={() => { setContactInfoOpen(false); openChatSearch(); }}><Search /> Search</button>
              </div>
              <ul className="contact-info-meta">
                <li><Heart /> {selected.favourite ? "In favourites" : "Not in favourites"}</li>
                <li><Timer /> Disappearing: {selected.disappearing === "24h" ? "24 hours" : selected.disappearing === "7d" ? "7 days" : selected.disappearing === "90d" ? "90 days" : "Off"}</li>
                <li><ListPlus /> Lists: {(selected.lists && selected.lists.length) ? selected.lists.join(", ") : "None"}</li>
              </ul>
            </div>
          )}

          {disappearOpen && (
            <div className="disappear-modal" role="dialog" aria-label="Disappearing messages">
              <div className="disappear-card">
                <header>
                  <strong>Disappearing messages</strong>
                  <button type="button" onClick={() => setDisappearOpen(false)} aria-label="Close"><X /></button>
                </header>
                <p>New messages will disappear after the selected duration.</p>
                {([
                  ["off", "Off"],
                  ["24h", "24 hours"],
                  ["7d", "7 days"],
                  ["90d", "90 days"],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={(selected.disappearing || "off") === value ? "active" : ""}
                    onClick={() => setDisappearing(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div
            className="message-area premium-scroll"
            ref={messageAreaRef}
            onScroll={updateMessageWindow}
            tabIndex={0}
            aria-label="Conversation messages"
          >
            {loadingOlder && <div className="history-loader">Loading older messages...</div>}
            <div className="day-pill">Today</div>
            <div className="encryption">Messages and calls are end-to-end encrypted.<br /><span>No one outside of this chat, not even ChatX, can read or listen to them.</span> <b>Learn more</b></div>
            <div className="message-virtual-canvas" style={{ height: visibleMessages.length * MESSAGE_ROW_HEIGHT }}>
            {visibleMessages.slice(messageRange.start, messageRange.end).map((item, visibleIndex) => (
              <div
                key={item.backendId || `msg-${item.id}`}
                className={`message-row ${item.sent ? "sent" : ""} ${selectMode && selectedMessageIds.includes(item.id) ? "is-selected" : ""}`}
                style={{ top: (messageRange.start + visibleIndex) * MESSAGE_ROW_HEIGHT }}
                onContextMenu={(event) => { event.preventDefault(); if (!selectMode) { setReactionTarget(null); setFullReactionTarget(item.id); } }}
                onPointerDown={() => { if (!selectMode) startLongPress(item.id); }}
                onPointerUp={cancelLongPress}
                onPointerCancel={cancelLongPress}
                onClick={() => { if (selectMode) toggleSelectMessage(item.id); }}
              >
                {selectMode && (
                  <button
                    type="button"
                    className={`msg-select-check ${selectedMessageIds.includes(item.id) ? "on" : ""}`}
                    aria-label={selectedMessageIds.includes(item.id) ? "Deselect message" : "Select message"}
                    onClick={(event) => { event.stopPropagation(); toggleSelectMessage(item.id); }}
                  >
                    {selectedMessageIds.includes(item.id) ? <SquareCheck /> : <Square />}
                  </button>
                )}
                <div className="message-content" onClick={() => { if (!selectMode) openQuickReactions(item.id); }}>
                {item.audioUrl ? (
                  <div className="voice-note-bubble">
                    <Mic size={16} />
                    <audio controls preload="metadata" src={item.audioUrl} />
                    <time>
                      {item.time}
                      {item.sent && (
                        <CheckCheck
                          size={13}
                          className={item.status === "seen" ? "tick-seen" : item.status === "delivered" ? "tick-delivered" : "tick-sent"}
                        />
                      )}
                    </time>
                  </div>
                ) : item.file && item.file.url && item.file.kind === "image" ? (
                  <div className="media-message">
                    <a href={item.file.url} target="_blank" rel="noreferrer">
                      <img src={item.file.url} alt={item.file.name} loading="lazy" />
                    </a>
                    <time>
                      {item.time}
                      {item.sent && (
                        <CheckCheck
                          size={13}
                          className={item.status === "seen" ? "tick-seen" : item.status === "delivered" ? "tick-delivered" : "tick-sent"}
                        />
                      )}
                    </time>
                  </div>
                ) : item.file && item.file.url && item.file.kind === "video" ? (
                  <div className="media-message">
                    <video controls preload="metadata" src={item.file.url} />
                    <time>
                      {item.time}
                      {item.sent && (
                        <CheckCheck
                          size={13}
                          className={item.status === "seen" ? "tick-seen" : item.status === "delivered" ? "tick-delivered" : "tick-sent"}
                        />
                      )}
                    </time>
                  </div>
                ) : item.file ? (
                  <div className="file-message">
                    <span><FileText /></span>
                    <div>
                      {item.file.url
                        ? <a href={item.file.url} target="_blank" rel="noreferrer" download><strong>{item.file.name}</strong></a>
                        : <strong>{item.file.name}</strong>}
                      <small>{item.file.size}</small>
                    </div>
                    <time>
                      {item.time}
                      {item.sent && (
                        <CheckCheck
                          size={13}
                          className={item.status === "seen" ? "tick-seen" : item.status === "delivered" ? "tick-delivered" : "tick-sent"}
                        />
                      )}
                    </time>
                  </div>
                ) : (
                  <div className="bubble">
                    <p>{item.text}</p>
                    <time>
                      {item.time}
                      {item.sent && (
                        <CheckCheck
                          size={13}
                          className={item.status === "seen" ? "tick-seen" : item.status === "delivered" ? "tick-delivered" : "tick-sent"}
                        />
                      )}
                    </time>
                  </div>
                )}
                {reactions[item.id] && <div className="message-reactions">
                  {Object.entries(reactions[item.id]).map(([emoji, count]) => <button key={emoji} onClick={(event) => { event.stopPropagation(); addReaction(item.id, emoji); }}>{emoji} <b>{count}</b></button>)}
                </div>}
                {reactionTarget === item.id && <div className="quick-reactions" onClick={(event) => event.stopPropagation()}>
                  {quickReactions.map((emoji) => <button key={emoji} onClick={() => addReaction(item.id, emoji)}>{emoji}</button>)}
                  <button className="more-reactions" onClick={() => { setReactionTarget(null); setFullReactionTarget(item.id); }}>+</button>
                </div>}
                </div>
              </div>
            ))}
            </div>
          </div>

          {voicePhase !== "idle" && (
            <div className={`voice-note-bar ${voicePhase}`}>
              {voicePhase === "recording" ? (
                <>
                  <i className="voice-dot" />
                  <strong>Recording... {formatVoiceClock(voiceSeconds)}</strong>
                  <button type="button" onClick={() => mediaRecorderRef.current?.stop()} aria-label="Stop recording"><Square /></button>
                  <button type="button" className="voice-cancel" onClick={discardVoiceNote} aria-label="Cancel recording"><X /></button>
                </>
              ) : (
                <>
                  <Mic size={16} />
                  <strong>Voice note - {formatVoiceClock(voiceSeconds)}</strong>
                  {voicePreviewUrl && <audio controls src={voicePreviewUrl} />}
                  <button type="button" className="voice-cancel" onClick={discardVoiceNote} disabled={voiceSending} aria-label="Discard voice note"><Trash2 /></button>
                  <button type="button" className="voice-send" onClick={() => void sendVoiceNote()} disabled={voiceSending} aria-label="Send voice note">
                    {voiceSending ? "Sending..." : <><Send size={16} /> Send</>}
                  </button>
                </>
              )}
            </div>
          )}

          <form className="composer" onSubmit={sendMessage}>
            <input ref={fileInputRef} className="hidden-attachment-input" type="file" onChange={(event) => uploadAttachment(event.target.files?.[0])} />
            <button type="button" className={emojiOpen ? "active-tool" : ""} onClick={() => { setEmojiOpen((open) => !open); setAttachmentOpen(false); }} aria-label="Open emoji picker"><Smile /></button>
            <button type="button" className={attachmentOpen ? "active-tool" : ""} onClick={() => { setAttachmentOpen((open) => !open); setEmojiOpen(false); }} aria-label="Attach"><Paperclip /></button>
            <input
              ref={messageInputRef}
              value={message}
              onChange={(event) => handleComposerChange(event.target.value)}
              placeholder={voicePhase === "recording" ? "Recording voice note?" : peerTyping ? "Contact is typing?" : "Type a message"}
              disabled={voicePhase !== "idle"}
            />
            {message.trim() ? (
              <button className="send" aria-label="Send"><Send /></button>
            ) : (
              <button
                type="button"
                className={`voice ${voicePhase === "recording" ? "recording" : ""}`}
                onClick={() => void startVoiceMessage()}
                aria-label={voicePhase === "recording" ? "Stop recording" : "Record voice note"}
              >
                {voicePhase === "recording" ? <Square /> : <Mic />}
              </button>
            )}
            {emojiOpen && <EmojiPicker onSelect={insertEmoji} onClose={() => setEmojiOpen(false)} />}
            {attachmentOpen && <AttachmentMenu onChoose={chooseAttachment} onClose={() => setAttachmentOpen(false)} />}
          </form>
          {fullReactionTarget !== null && <div className="reaction-picker-layer"><EmojiPicker compact onSelect={(emoji) => addReaction(fullReactionTarget, emoji)} onClose={() => setFullReactionTarget(null)} /></div>}
          </>)}
        </section>
        </>)}
      </section>
      {createOpen && (
        <div className="create-overlay" role="dialog" aria-modal="true" aria-label={`Create in ${panelTitle}`}>
          <form className="create-modal" onSubmit={createSectionItem}>
            <button className="create-close" type="button" onClick={() => setCreateOpen(false)} aria-label="Close"><X /></button>
            <span>Create new</span>
            <h2>New {sectionNoun[activeNav]}</h2>
            <label>
              Name
              <input autoFocus value={createName} onChange={(event) => setCreateName(event.target.value)} placeholder={`Enter ${activeNav.toLowerCase()} name`} />
            </label>
            <button className="create-submit">Create <Plus size={17} /></button>
          </form>
        </div>
      )}
      {mobilePanel && <button className="mobile-backdrop" onClick={() => setMobilePanel(null)} aria-label="Close panel" />}
      {toast && <div className="toast"><Volume2 size={16} />{toast}</div>}
      <VoiceCallSystem
        currentUser={{ name: profileName, avatar: profileAvatar }}
        currentUserId={currentUserId}
        request={callRequest}
        onRequestHandled={() => setCallRequest(null)}
        onHistoryChange={setCallHistory}
      />
    </main>
  );
}
