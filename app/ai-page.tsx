"use client";

import {
  Bot, Copy, FileText, Menu, MessageSquarePlus, Mic,
  MoreVertical, Paperclip, Pin, PinOff, Search, Send, Smile, Sparkles,
  ThumbsDown, ThumbsUp, Trash2, Volume2, VolumeX, X,
} from "lucide-react";
import { FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import EmojiPicker from "./emoji-picker";
import { getAccessToken } from "./lib/api";
import type { VoiceRecognition } from "./voice-call";

type AiMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  file?: { name: string; type: string; preview?: string; text?: string };
  images?: Array<{ url: string; alt: string }>;
  rating?: "like" | "dislike";
};

type Conversation = {
  id: string;
  title: string;
  pinned: boolean;
  updatedAt: string;
  messages: AiMessage[];
};

const AI_API_URL = process.env.NEXT_PUBLIC_AI_API_URL ?? "";
const STORAGE_KEY = "chatx-ai-conversations";

const welcomeMessage: AiMessage = {
  id:"welcome", role:"assistant", createdAt:new Date().toISOString(),
  content:"Hi! I’m **ChatX AI**. Ask me anything — coding, writing, studying, planning, translation, or ideas — and I’ll give you a clear, detailed answer.",
};

function newConversation(): Conversation {
  return { id:crypto.randomUUID(), title:"New AI Chat", pinned:false, updatedAt:new Date().toISOString(), messages:[welcomeMessage] };
}

function demoResponse(prompt: string, file?: AiMessage["file"]) {
  const text = prompt.trim();
  const lower = text.toLowerCase();

  if (file?.text) {
    const words = file.text.trim().split(/\s+/).filter(Boolean);
    return [
      `## Document analysis: ${file.name}`,
      "",
      `**Length:** about ${words.length} words`,
      "",
      "### Content preview",
      file.text.slice(0, 900) + (file.text.length > 900 ? "…" : ""),
      "",
      "### What I can do next",
      "- Full summary",
      "- Key points / action items",
      "- Rewrite in simpler language",
      "- Q&A on any section",
    ].join("\n");
  }

  if (/^(hi|hello|hey|salam)\b/i.test(lower)) {
    return "## Hello!\n\nI’m ChatX AI. Ask any question and I’ll answer in full detail — writing, code, explanations, plans, translations, and more.";
  }

  if (lower.includes("email")) {
    return [
      "## Professional email draft",
      "",
      "**Subject:** Following up",
      "",
      "Hi [Name],",
      "",
      "I hope you’re doing well. I’m writing about [topic].",
      "",
      "- Current update: [status]",
      "- Requested next step: [action]",
      "- Preferred timeline: [date]",
      "",
      "Please let me know what works best for you.",
      "",
      "Best regards,",
      "[Your Name]",
      "",
      "Tell me the exact purpose and tone, and I’ll rewrite this completely for your case.",
    ].join("\n");
  }

  if (lower.includes("code") || lower.includes("function") || lower.includes("program")) {
    return [
      "## Complete code example",
      "",
      "```typescript",
      "export function solve(input: string): string {",
      "  const cleaned = input.trim();",
      "  if (!cleaned) throw new Error(\"Input is required\");",
      "  return cleaned;",
      "}",
      "",
      "console.log(solve(\"ChatX AI\"));",
      "```",
      "",
      "### Explanation",
      "1. Accepts text input",
      "2. Cleans whitespace",
      "3. Validates empty values",
      "4. Returns a usable result",
      "",
      "Share your exact language and requirements for a full custom solution.",
    ].join("\n");
  }

  if (lower.includes("explain") || lower.includes("what is") || lower.includes("how to") || lower.includes("kya hai") || lower.includes("kaise")) {
    return [
      "## Detailed explanation",
      "",
      `### Question`,
      text,
      "",
      "### Overview",
      "Here’s a clear full explanation of your topic.",
      "",
      "### Step-by-step",
      "1. Start with the basic idea",
      "2. Break it into smaller parts",
      "3. Use a practical example",
      "4. Note common mistakes",
      "5. Finish with a quick checklist",
      "",
      "### Practical example",
      "Apply the steps on one real case, then verify the result.",
      "",
      "### Checklist",
      "- Understand the goal",
      "- Follow each step",
      "- Test with a simple example",
      "- Improve based on results",
      "",
      "Add your level and use case, and I’ll expand this into a deeper custom answer.",
    ].join("\n");
  }

  return [
    "## Detailed answer",
    "",
    `### Your request`,
    text,
    "",
    "### Full response",
    "Here’s a complete way to handle this:",
    "",
    "1. **Goal** — define what a successful result looks like",
    "2. **Steps** — break the work into clear stages",
    "3. **Draft** — create the first complete version",
    "4. **Improve** — fix clarity, accuracy, and quality",
    "5. **Finalize** — review and deliver",
    "",
    "### Recommended approach",
    "- Keep it simple first",
    "- Add detail where it improves quality",
    "- Use examples to make ideas concrete",
    "- Verify important points before using them",
    "",
    "Tell me the exact output you want (essay, code, plan, study notes, email, etc.), and I’ll generate the finished detailed result.",
  ].join("\n");
}

/** Error replies saved by earlier builds, which leaked billing and setup detail. */
const LEGACY_ERROR = /out of OpenAI credits|no credits remaining|platform\.openai\.com|OPENAI_API_KEY|isn't switched on for this app/i;

function readStoredConversations() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as Conversation[];
    // History is replayed on every load, so old error messages stayed on screen
    // long after the cause was fixed. Drop them instead of re-showing them.
    const cleaned = parsed.map((conversation) => ({
      ...conversation,
      messages: (conversation.messages ?? []).filter(
        (message) => !(message.role === "assistant" && LEGACY_ERROR.test(message.content)),
      ),
    })).filter((conversation) => conversation.messages.length);
    return cleaned.length ? cleaned : [newConversation()];
  } catch {
    return [newConversation()];
  }
}

export default function AiPage({ currentUser }: { currentUser: { name: string; avatar: string } }) {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState("");
  const [query, setQuery] = useState("");
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [attachedFile, setAttachedFile] = useState<AiMessage["file"]>();
  const [error, setError] = useState("");
  const [mobileChats, setMobileChats] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<VoiceRecognition | null>(null);
  const streamingRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const stored = readStoredConversations();
      setConversations(stored);
      setActiveId(stored[0].id);
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (conversations.length) localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
  }, [conversations]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "0px";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 150)}px`;
  }, [input]);

  const active = conversations.find((conversation) => conversation.id === activeId);
  const visibleConversations = useMemo(() =>
    [...conversations]
      .filter((conversation) => conversation.title.toLowerCase().includes(query.toLowerCase()))
      .sort((a,b) => Number(b.pinned)-Number(a.pinned) || +new Date(b.updatedAt)-+new Date(a.updatedAt)),
  [conversations, query]);

  useLayoutEffect(() => {
    messagesRef.current?.scrollTo({ top:messagesRef.current.scrollHeight, behavior:"smooth" });
  }, [active?.messages, typing]);

  function updateConversation(conversationId: string, update: (conversation: Conversation) => Conversation) {
    setConversations((current) => current.map((conversation) => conversation.id === conversationId ? update(conversation) : conversation));
  }

  function startNewChat() {
    const conversation = newConversation();
    setConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
    setMobileChats(false);
    setInput("");
    setAttachedFile(undefined);
  }

  async function requestAnswer(prompt: string, conversationId: string, file?: AiMessage["file"]) {
    try {
      const token = getAccessToken();
      const response = await fetch(`${AI_API_URL}/api/v1/ai/chat`, {
        method:"POST",
        headers:{
          "Content-Type":"application/json",
          "X-User-Id":"me",
          "X-User-Name":currentUser.name,
          // Lets the server store generated images on the backend instead of
          // inlining megabytes of base64 into the reply.
          ...(token ? { Authorization:`Bearer ${token}` } : {}),
        },
        body:JSON.stringify({ conversation_id:conversationId, message:prompt, file }),
      });
      const payload = await response.json() as {
        message?: string; response?: string; error?: string;
        images?: Array<{ url: string; alt: string }>;
      };
      if (!response.ok) {
        // Show what actually went wrong. Substituting canned text here hid real
        // failures — a rejected API key looked like a normal answer. The server
        // already phrases these for humans, so render it as plain prose rather
        // than dumping it into a code block.
        const reason = payload.error ?? `AI request failed (${response.status}).`;
        setError(reason);
        return { text: `⚠️ ${reason}`, images: [] };
      }
      return {
        text: payload.message ?? payload.response ?? demoResponse(prompt,file),
        images: payload.images?.filter((image) => image.url) ?? [],
      };
    } catch {
      // Genuinely unreachable (server down, offline) — fall back to local text.
      return { text: demoResponse(prompt,file), images: [] };
    }
  }

  function streamAnswer(conversationId: string, fullText: string, images: AiMessage["images"] = []) {
    if (streamingRef.current) clearInterval(streamingRef.current);
    const messageId = crypto.randomUUID();
    const words = fullText.split(/(\s+)/);
    let index = 0;
    updateConversation(conversationId, (conversation) => ({
      ...conversation,
      // Images attach up front so a generated picture appears immediately
      // rather than after the text has finished typing out.
      messages:[...conversation.messages,{ id:messageId,role:"assistant",content:"",createdAt:new Date().toISOString(),images }],
    }));
    setTyping(false);
    streamingRef.current = setInterval(() => {
      index += 1;
      updateConversation(conversationId, (conversation) => ({
        ...conversation,
        updatedAt:new Date().toISOString(),
        messages:conversation.messages.map((message) => message.id === messageId ? { ...message, content:words.slice(0,index).join("") } : message),
      }));
      if (index >= words.length) {
        if (streamingRef.current) clearInterval(streamingRef.current);
        streamingRef.current = null;
      }
    }, 28);
  }

  async function sendMessage(event?: FormEvent, override?: string) {
    event?.preventDefault();
    const clean = (override ?? input).trim();
    if ((!clean && !attachedFile) || !activeId || typing) return;
    const userMessage: AiMessage = {
      id:crypto.randomUUID(), role:"user", content:clean || `Analyze ${attachedFile?.name}`,
      createdAt:new Date().toISOString(), file:attachedFile,
    };
    const currentFile = attachedFile;
    updateConversation(activeId, (conversation) => ({
      ...conversation,
      title:conversation.title === "New AI Chat" ? (clean || attachedFile?.name || "AI Chat").slice(0,42) : conversation.title,
      updatedAt:new Date().toISOString(), messages:[...conversation.messages,userMessage],
    }));
    setInput("");
    setAttachedFile(undefined);
    setError("");
    setTyping(true);
    const response = await requestAnswer(userMessage.content, activeId, currentFile);
    streamAnswer(activeId,response.text,response.images);
  }

  function regenerate(messageId: string) {
    if (!active) return;
    const index = active.messages.findIndex((message) => message.id === messageId);
    const previous = [...active.messages.slice(0,index)].reverse().find((message) => message.role === "user");
    if (!previous) return;
    updateConversation(active.id, (conversation) => ({ ...conversation, messages:conversation.messages.filter((message) => message.id !== messageId) }));
    setTyping(true);
    void requestAnswer(previous.content,active.id,previous.file).then((answer) => streamAnswer(active.id,answer.text,answer.images));
  }

  function rateMessage(messageId: string, rating: "like" | "dislike") {
    if (!active) return;
    updateConversation(active.id, (conversation) => ({
      ...conversation,
      messages:conversation.messages.map((message) => message.id === messageId ? { ...message,rating:message.rating === rating ? undefined : rating } : message),
    }));
  }

  function renameConversation(conversation: Conversation) {
    const title = window.prompt("Rename conversation",conversation.title)?.trim();
    if (title) updateConversation(conversation.id, (item) => ({ ...item,title }));
  }

  function deleteConversation(id: string) {
    if (!window.confirm("Delete this AI conversation?")) return;
    void fetch(`${AI_API_URL}/api/v1/ai/conversations/${id}`, {
      method:"DELETE", headers:{ "X-User-Id":"me" },
    }).catch(() => undefined);
    setConversations((current) => {
      const remaining = current.filter((conversation) => conversation.id !== id);
      if (activeId === id) setActiveId(remaining[0]?.id ?? "");
      return remaining;
    });
  }

  function selectFile(file?: File) {
    if (!file) return;
    if (file.size > 10*1024*1024) return setError("Files must be smaller than 10MB.");
    const attachment: AiMessage["file"] = { name:file.name,type:file.type };
    const reader = new FileReader();
    reader.onload = () => {
      if (file.type.startsWith("image/")) attachment.preview = String(reader.result);
      else if (file.type.startsWith("text/") || /\.(md|json|js|ts|tsx|py|css|html)$/i.test(file.name)) attachment.text = String(reader.result);
      setAttachedFile({ ...attachment });
    };
    if (file.type.startsWith("image/")) reader.readAsDataURL(file);
    else reader.readAsText(file);
  }

  function startVoiceInput() {
    if (listening) return recognitionRef.current?.stop();
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) return setError("Voice input requires Chrome or Edge.");
    const recognition = new Recognition();
    recognition.lang = "en-US"; recognition.continuous = false; recognition.interimResults = false;
    recognitionRef.current = recognition;
    recognition.onresult = (event) => {
      const transcript = event.results[event.results.length-1]?.[0]?.transcript?.trim();
      if (transcript) { setInput(transcript); void sendMessage(undefined,transcript); }
    };
    recognition.onerror = () => { setListening(false); setError("I could not understand the microphone."); };
    recognition.onend = () => setListening(false);
    setListening(true); recognition.start();
  }

  function speakMessage(content: string) {
    if (speaking) { speechSynthesis.cancel(); setSpeaking(false); return; }
    speechSynthesis.cancel();
    const speech = new SpeechSynthesisUtterance(content.replace(/[#*`]/g,""));
    speech.onend = () => setSpeaking(false);
    setSpeaking(true); speechSynthesis.speak(speech);
  }

  return (
    <section className="ai-page">
      <aside className={`ai-conversations ${mobileChats ? "open" : ""}`}>
        <header><div className="ai-orb small"><Sparkles /></div><div><strong>ChatX AI</strong><span>Your intelligent assistant</span></div><button className="ai-mobile-close" onClick={() => setMobileChats(false)}><X /></button></header>
        <button className="new-ai-chat" onClick={startNewChat}><MessageSquarePlus /> New AI Chat</button>
        <label className="ai-search"><Search /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search AI chats" /></label>
        <div className="ai-chat-list premium-scroll">
          {visibleConversations.map((conversation) => <button className={activeId === conversation.id ? "active" : ""} key={conversation.id} onClick={() => { setActiveId(conversation.id);setMobileChats(false); }}>
            <Bot /><div><strong>{conversation.title}</strong><span>{new Date(conversation.updatedAt).toLocaleDateString()}</span></div>
            {conversation.pinned && <Pin className="pinned" />}
            <span className="ai-chat-actions"><i onClick={(event) => { event.stopPropagation();updateConversation(conversation.id,(item) => ({ ...item,pinned:!item.pinned })); }}>{conversation.pinned ? <PinOff /> : <Pin />}</i><i onClick={(event) => { event.stopPropagation();renameConversation(conversation); }}><MoreVertical /></i><i onClick={(event) => { event.stopPropagation();deleteConversation(conversation.id); }}><Trash2 /></i></span>
          </button>)}
        </div>
      </aside>

      <section className="ai-chat">
        <header>
          <button className="ai-mobile-menu" onClick={() => setMobileChats(true)}><Menu /></button>
          <div className="ai-orb"><Sparkles /></div><div><strong>ChatX AI Assistant</strong><span><i /> Online</span></div>
          <button onClick={startNewChat}><MessageSquarePlus /></button><button><MoreVertical /></button>
        </header>
        <div className="ai-messages premium-scroll" ref={messagesRef}>
          {active?.messages.map((message) => <article className={message.role} key={message.id}>
            <div className="ai-message-avatar">{message.role === "assistant" ? <Sparkles /> : <img src={currentUser.avatar} alt="" />}</div>
            <div className="ai-message-wrap">
              {message.file && <div className="ai-file-preview">{message.file.preview ? <img src={message.file.preview} alt="" /> : <FileText />}<div><strong>{message.file.name}</strong><span>{message.file.type || "Document"}</span></div></div>}
              <div className="ai-message-content"><ReactMarkdown remarkPlugins={[remarkGfm]} components={{
                code({ className,children,...props }) {
                  return <code className={className} {...props}>{children}</code>;
                },
              }}>{message.content}</ReactMarkdown></div>
              {message.images?.length ? (
                <div className="ai-generated-images">
                  {message.images.map((image) => (
                    <a key={image.url} href={image.url} target="_blank" rel="noreferrer" title="Open full size">
                      <img src={image.url} alt={image.alt} loading="lazy" />
                    </a>
                  ))}
                </div>
              ) : null}
              <div className="ai-message-meta"><time>{new Date(message.createdAt).toLocaleTimeString([],{hour:"2-digit",minute:"2-digit"})}</time>{message.role === "assistant" && <div>
                <button title="Copy" onClick={() => navigator.clipboard.writeText(message.content)}><Copy /></button>
                <button title="Regenerate" onClick={() => regenerate(message.id)}><Sparkles /></button>
                <button className={message.rating === "like" ? "active" : ""} onClick={() => rateMessage(message.id,"like")}><ThumbsUp /></button>
                <button className={message.rating === "dislike" ? "active" : ""} onClick={() => rateMessage(message.id,"dislike")}><ThumbsDown /></button>
                <button title="Read aloud" onClick={() => speakMessage(message.content)}>{speaking ? <VolumeX /> : <Volume2 />}</button>
              </div>}</div>
            </div>
          </article>)}
          {typing && <article className="assistant"><div className="ai-message-avatar"><Sparkles /></div><div className="ai-typing"><i /><i /><i /></div></article>}
          {!active && <div className="ai-empty"><div className="ai-orb"><Sparkles /></div><h2>Start a new AI conversation</h2><button onClick={startNewChat}>New AI Chat</button></div>}
        </div>
        <div className="ai-suggestions">{["Write an email","Generate TypeScript code","Summarize a document","Brainstorm ideas"].map((item) => <button key={item} onClick={() => { setInput(item);textareaRef.current?.focus(); }}>{item}</button>)}</div>
        {error && <div className="ai-error">{error}<button onClick={() => setError("")}><X /></button></div>}
        <form className="ai-composer" onSubmit={sendMessage}>
          {attachedFile && <div className="ai-attached-file">{attachedFile.preview ? <img src={attachedFile.preview} alt="" /> : <FileText />}<span>{attachedFile.name}</span><button type="button" onClick={() => setAttachedFile(undefined)}><X /></button></div>}
          <textarea ref={textareaRef} rows={1} value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault();event.currentTarget.form?.requestSubmit(); } }} placeholder={listening ? "Listening…" : "Message ChatX AI…"} />
          <div className="ai-input-actions">
            <input ref={fileInputRef} hidden type="file" accept="image/*,.pdf,.txt,.md,.doc,.docx,.json,.js,.ts,.tsx,.py,.css,.html" onChange={(event) => selectFile(event.target.files?.[0])} />
            <button type="button" onClick={() => setEmojiOpen((value) => !value)}><Smile /></button>
            <button type="button" onClick={() => fileInputRef.current?.click()}><Paperclip /></button>
            <button type="button" className={listening ? "listening" : ""} onClick={startVoiceInput}><Mic /></button>
            <span>ChatX AI can make mistakes. Check important information.</span>
            <button className="ai-send" aria-label="Send"><Send /></button>
          </div>
          {emojiOpen && <EmojiPicker compact onSelect={(emoji) => setInput((value) => value+emoji)} onClose={() => setEmojiOpen(false)} />}
        </form>
      </section>
      {mobileChats && <button className="ai-mobile-backdrop" onClick={() => setMobileChats(false)} />}
    </section>
  );
}
