import { prisma } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { resolveNewChatModel } from "@/lib/resolveNewChatModel";
import { requireUserId } from "@/lib/auth";
import { deleteExpiredTemporaryChats, deleteStaleEmptyChats } from "@/lib/temporaryChat";
import { parseDefaultMode } from "@/lib/firstRun";
import { repairBlankTitles } from "@/lib/chat/conversationTitle";
import { getSettingsKey } from "@/lib/settings";

export async function GET(req: NextRequest) {
  try {
    const userId = await requireUserId();
    const { searchParams } = new URL(req.url);
    const hasNote = searchParams.get("hasNote") === "true";

    try {
      await deleteExpiredTemporaryChats(userId);
      await deleteStaleEmptyChats(userId);
    } catch (e) {
      console.error("Temporary chat cleanup failed:", e); // never let it break the list
    }
    await repairBlankTitles(userId).catch((e) => console.error("Title repair failed:", e));
    // kind "main": team leads have no parent either, and their chats stay out of the sidebar.
    const where = { userId, temporary: false, parentId: null, kind: "main", ...(hasNote ? { note: { not: null } } : {}) };

    const conversations = await prisma.conversation.findMany({
      select: {
        id: true,
        title: true,
        model: true,
        note: true,
        workingFolder: true,
        pinned: true,
        archived: true,
        forkedFromId: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: { messages: true },
        },
      },
      where,
      orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
    });

    return NextResponse.json(conversations);
  } catch (error) {
    console.error("Failed to fetch conversations:", error);
    return NextResponse.json(
      { error: "Failed to fetch conversations" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = await requireUserId();
    const {
      title,
      model: bodyModel,
      persona,
      systemPrompt,
      contextLength,
      temperature,
      topP,
      maxTokens,
      temporary,
      memoryDisabled,
    } = await req.json();

    const picked = bodyModel ? { id: bodyModel as string, replaced: null, auto: false, name: undefined } : await resolveNewChatModel(userId);
    const model = picked.id;

    const conversation = await prisma.conversation.create({
      data: {
        userId,
        title: title || "New Chat",
        model,
        persona,
        systemPrompt,
        contextLength: contextLength ?? 8192,
        temperature,
        topP,
        maxTokens,
        temporary: temporary === true,
        memoryDisabled: memoryDisabled === true,
      },
    });
    // The chat's mode lives in the browser (vas:mode:<id>), so the user's saved starting mode goes back for the client to store.
    const defaultMode = parseDefaultMode(await getSettingsKey(userId, "defaultMode"));

    // modelReplaced: the server picked `to` (the saved default was gone, `from`, or none was saved); the page says so.
    return NextResponse.json({ ...conversation, defaultMode, ...(picked.auto && { modelReplaced: { from: picked.replaced, to: model, name: picked.name } }) }, { status: 201 });
  } catch (error) {
    console.error("Failed to create conversation:", error);
    return NextResponse.json(
      { error: "Failed to create conversation" },
      { status: 500 },
    );
  }
}
