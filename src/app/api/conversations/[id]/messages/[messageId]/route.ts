import { prisma } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { findConversationMessage } from "@/lib/api/messages";
import { requireUserId } from "@/lib/auth";
import { keepReadFilesMarker } from "@/lib/files/folderTools";
import { keepWebTextMarker } from "@/lib/browserExtension";

function messageLookupErrorResponse(reason: "not_found" | "wrong_conversation") {
  return reason === "not_found"
    ? NextResponse.json({ error: "Message not found" }, { status: 404 })
    : NextResponse.json({ error: "Message not in this conversation" }, { status: 400 });
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; messageId: string }> }
) {
  try {
    const userId = await requireUserId();
    const { id, messageId } = await params;
    const { content } = await req.json();

    if (!content || typeof content !== "string") {
      return NextResponse.json({ error: "Content is required" }, { status: 400 });
    }

    const result = await findConversationMessage(id, messageId, userId);
    if (!result.ok) return messageLookupErrorResponse(result.reason);

    // An edit can't lift the gates: the readFiles and web-text markers of the old parts stay.
    const newParts = keepWebTextMarker(
      result.message.parts,
      keepReadFilesMarker(result.message.parts, JSON.stringify([{ type: "text", text: content }])),
    );
    const updatedMessage = await prisma.message.update({ where: { id: messageId }, data: { content, parts: newParts } });

    return NextResponse.json({
      id: updatedMessage.id,
      role: updatedMessage.role,
      content: updatedMessage.content,
      parts: newParts ? JSON.parse(newParts) : [{ type: "text", text: updatedMessage.content }],
      createdAt: updatedMessage.createdAt,
    });
  } catch (error) {
    console.error("Failed to update message:", error);
    return NextResponse.json({ error: "Failed to update message" }, { status: 500 });
  }
}
