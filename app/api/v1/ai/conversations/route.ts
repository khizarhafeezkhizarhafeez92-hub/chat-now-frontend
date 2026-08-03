import { NextRequest, NextResponse } from "next/server";
import { aiStore } from "../store";

export async function GET(request: NextRequest) {
  const userId = request.headers.get("X-User-Id") ?? "demo-user";
  const conversations = Array.from(aiStore.conversations.values())
    .filter((conversation) => conversation.userId === userId)
    .sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  return NextResponse.json(conversations);
}
