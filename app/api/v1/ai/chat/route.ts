import { NextRequest, NextResponse } from "next/server";
import { aiStore, ensureConversation } from "../store";

// The model call, the provider keys and the tools all live in the Python backend
// now. This route keeps only what is genuinely the frontend's: the conversation
// list the sidebar renders, and the last few turns sent along as context.

const BACKEND_URL = process.env.BACKEND_API_URL
  ?? process.env.NEXT_PUBLIC_API_URL
  ?? "http://127.0.0.1:8000";

/** The only failure text a user ever sees when the backend cannot answer. */
const USER_FACING_ERROR = "Sorry, I couldn't process your request. Please try again later.";

type ChatBody = {
  conversation_id?: string;
  message?: string;
  file?: { name?: string; type?: string; text?: string; preview?: string };
};

type BackendReply = {
  message?: string;
  images?: Array<{ url: string; alt: string; revised_prompt?: string }>;
  detail?: string;
};

/**
 * Generated images come back as a path relative to the API origin, so they 404
 * if the browser resolves them against the Next.js origin instead.
 */
function absoluteUrl(url: string) {
  return url.startsWith("/") ? `${BACKEND_URL}${url}` : url;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json() as ChatBody;
    const prompt = body.message?.trim();
    if (!prompt) return NextResponse.json({ error: "message is required" }, { status: 400 });

    const userId = request.headers.get("X-User-Id") ?? "demo-user";
    const conversationId = body.conversation_id ?? crypto.randomUUID();
    ensureConversation(conversationId, userId, prompt);

    const history = aiStore.messages
      .filter((message) => message.conversationId === conversationId)
      .slice(-12)
      .map((message) => ({
        role: message.role as "user" | "assistant",
        content: message.content,
      }));

    aiStore.messages.push({
      id: crypto.randomUUID(),
      conversationId,
      userId,
      role: "user",
      content: prompt,
      createdAt: new Date().toISOString(),
    });

    // Forwarded so the backend can store generated images against the account
    // rather than returning multi-megabyte data URLs.
    const authorization = request.headers.get("Authorization");

    const response = await fetch(`${BACKEND_URL}/api/v1/ai/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify({ message: prompt, history, file: body.file }),
      cache: "no-store",
    });

    const payload = await response.json().catch(() => ({})) as BackendReply;
    if (!response.ok) {
      // The backend already phrases its failures for humans; anything else is an
      // internal detail and must not reach the chat.
      const reason = typeof payload.detail === "string" ? payload.detail : USER_FACING_ERROR;
      return NextResponse.json({ error: reason }, { status: response.status });
    }

    const text = payload.message ?? USER_FACING_ERROR;
    aiStore.messages.push({
      id: crypto.randomUUID(),
      conversationId,
      userId,
      role: "assistant",
      content: text,
      createdAt: new Date().toISOString(),
    });

    return NextResponse.json({
      conversation_id: conversationId,
      message: text,
      images: (payload.images ?? []).map((image) => ({
        url: absoluteUrl(image.url),
        alt: image.alt,
        revisedPrompt: image.revised_prompt,
      })),
    });
  } catch (error) {
    console.error("[ChatX AI] backend unreachable:", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: USER_FACING_ERROR }, { status: 502 });
  }
}
