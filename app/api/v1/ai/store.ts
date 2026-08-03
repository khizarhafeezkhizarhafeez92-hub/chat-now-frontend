export type StoredAiMessage = {
  id: string;
  conversationId: string;
  userId: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
};

export type StoredAiConversation = {
  id: string;
  userId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

type AiStore = {
  conversations: Map<string, StoredAiConversation>;
  messages: StoredAiMessage[];
};

declare global {
  var chatxAiStore: AiStore | undefined;
}

export const aiStore: AiStore = globalThis.chatxAiStore ?? {
  conversations: new Map(),
  messages: [],
};

if (process.env.NODE_ENV !== "production") globalThis.chatxAiStore = aiStore;

export function ensureConversation(id: string, userId: string, prompt: string) {
  const existing = aiStore.conversations.get(id);
  if (existing) {
    existing.updatedAt = new Date().toISOString();
    return existing;
  }
  const now = new Date().toISOString();
  const conversation: StoredAiConversation = {
    id,
    userId,
    title: prompt.slice(0, 42) || "New AI Chat",
    createdAt: now,
    updatedAt: now,
  };
  aiStore.conversations.set(id, conversation);
  return conversation;
}
