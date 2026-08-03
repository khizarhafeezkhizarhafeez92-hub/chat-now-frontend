import { NextRequest, NextResponse } from "next/server";
import { aiStore } from "../../store";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ conversationId: string }> },
) {
  const { conversationId } = await context.params;
  const userId = request.headers.get("X-User-Id") ?? "demo-user";
  const conversation = aiStore.conversations.get(conversationId);
  if (!conversation || conversation.userId !== userId) {
    return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
  }
  aiStore.conversations.delete(conversationId);
  aiStore.messages = aiStore.messages.filter((message) => message.conversationId !== conversationId);
  return NextResponse.json({ deleted: true });
}
