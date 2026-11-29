import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  requireUserId: vi.fn(),
  message: { findUnique: vi.fn() },
  feedback: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
  messageEval: { updateMany: vi.fn() },
}));
vi.mock("@/lib/auth", () => ({ requireUserId: h.requireUserId }));
vi.mock("@/lib/db", () => ({ prisma: { message: h.message, feedback: h.feedback, messageEval: h.messageEval } }));

import { PUT } from "@/app/api/feedback/route";

const put = (body: unknown) => PUT(new NextRequest("http://localhost/api/feedback", { method: "PUT", body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  h.requireUserId.mockResolvedValue("u1");
  h.message.findUnique.mockResolvedValue({ conversation: { userId: "u1" } });
  h.feedback.findUnique.mockResolvedValue(null);
  h.feedback.create.mockImplementation(async ({ data }: any) => ({ id: "f1", ...data }));
  h.feedback.update.mockImplementation(async ({ data }: any) => ({ id: "f1", ...data }));
  h.feedback.delete.mockResolvedValue({ id: "f1" });
  h.messageEval.updateMany.mockResolvedValue({ count: 1 });
});

describe("PUT /api/feedback correctness score", () => {
  const score = () => h.messageEval.updateMany.mock.calls.at(-1)?.[0];

  it("thumbs up scores 1, thumbs down scores 0", async () => {
    await put({ messageId: "m1", rating: 1 });
    expect(score()).toEqual({ where: { messageId: "m1" }, data: { correctnessScore: 1 } });
    await put({ messageId: "m1", rating: -1 });
    expect(score()).toEqual({ where: { messageId: "m1" }, data: { correctnessScore: 0 } });
  });

  it("toggling a thumb off clears the score", async () => {
    h.feedback.findUnique.mockResolvedValue({ id: "f1", rating: 1, comment: null });
    await put({ messageId: "m1", rating: 1 });
    expect(score()).toEqual({ where: { messageId: "m1" }, data: { correctnessScore: null } });
  });

  it("a failed score write still returns 200", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.messageEval.updateMany.mockRejectedValue(new Error("db down"));
    expect((await put({ messageId: "m1", rating: 1 })).status).toBe(200);
  });
});

describe("PUT /api/feedback comment", () => {
  it("creates feedback with the comment, and with null when none is sent", async () => {
    expect((await put({ messageId: "m1", rating: 1, comment: "  nice one  " })).status).toBe(200);
    expect(h.feedback.create).toHaveBeenLastCalledWith({ data: { messageId: "m1", rating: 1, comment: "nice one" } });
    await put({ messageId: "m1", rating: -1 });
    expect(h.feedback.create).toHaveBeenLastCalledWith({ data: { messageId: "m1", rating: -1, comment: null } });
  });

  it("same rating with a comment updates the comment instead of toggling off", async () => {
    h.feedback.findUnique.mockResolvedValue({ id: "f1", rating: 1, comment: null });
    expect((await put({ messageId: "m1", rating: 1, comment: "because" })).status).toBe(200);
    expect(h.feedback.update).toHaveBeenCalledWith({ where: { id: "f1" }, data: { rating: 1, comment: "because" } });
    expect(h.feedback.delete).not.toHaveBeenCalled();
  });

  it("same rating without a comment toggles off", async () => {
    h.feedback.findUnique.mockResolvedValue({ id: "f1", rating: 1, comment: "x" });
    const res = await put({ messageId: "m1", rating: 1 });
    expect(await res.json()).toEqual({ feedback: null, removed: true });
    expect(h.feedback.delete).toHaveBeenCalledTimes(1);
  });

  it("a changed rating without a comment keeps the saved comment (comment is left out of the update)", async () => {
    h.feedback.findUnique.mockResolvedValue({ id: "f1", rating: 1, comment: "keep" });
    await put({ messageId: "m1", rating: -1 });
    expect(h.feedback.update.mock.calls[0][0].data.comment).toBeUndefined();
  });

  it("an empty comment clears it", async () => {
    h.feedback.findUnique.mockResolvedValue({ id: "f1", rating: 1, comment: "x" });
    await put({ messageId: "m1", rating: 1, comment: "   " });
    expect(h.feedback.update).toHaveBeenCalledWith({ where: { id: "f1" }, data: { rating: 1, comment: null } });
  });

  it("is 400 over 1000 characters, accepts exactly 1000", async () => {
    expect((await put({ messageId: "m1", rating: 1, comment: "x".repeat(1001) })).status).toBe(400);
    expect((await put({ messageId: "m1", rating: 1, comment: "x".repeat(1000) })).status).toBe(200);
  });

  it.each([[5], [null], [{ a: 1 }], [["x"]]])("is 400 for a non-string comment (%j)", async (c) => {
    expect((await put({ messageId: "m1", rating: 1, comment: c })).status).toBe(400);
    expect(h.feedback.create).not.toHaveBeenCalled();
  });

  it("strips control characters but keeps newline and tab", async () => {
    await put({ messageId: "m1", rating: 1, comment: "a\u0000b\u0007c\td\ne\u001bf\u007f" });
    expect(h.feedback.create.mock.calls[0][0].data.comment).toBe("abc\td\nef");
  });

  it("is 404 for another user's message, writing nothing", async () => {
    h.message.findUnique.mockResolvedValue({ conversation: { userId: "someone-else" } });
    expect((await put({ messageId: "m1", rating: 1, comment: "hi" })).status).toBe(404);
    expect(h.feedback.create).not.toHaveBeenCalled();
    expect(h.feedback.update).not.toHaveBeenCalled();
  });
});
