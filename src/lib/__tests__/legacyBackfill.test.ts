import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const model = () => ({ updateMany: vi.fn().mockResolvedValue({ count: 0 }) });
  return {
    markerFind: vi.fn(),
    markerCreate: vi.fn().mockResolvedValue({}),
    transaction: vi.fn(),
    conversation: model(),
    knowledgeBase: model(),
    memory: model(),
    mcpServer: model(),
    appSetting: model(),
    trace: model(),
  };
});

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: h.transaction,
  },
}));

import { backfillLegacyData } from "@/lib/legacyBackfill";

beforeEach(() => {
  h.markerFind.mockReset().mockResolvedValue(null);
  h.markerCreate.mockReset().mockResolvedValue({});
  h.transaction.mockReset().mockImplementation((run: (tx: unknown) => Promise<void>) =>
    run({
      conversation: h.conversation,
      knowledgeBase: h.knowledgeBase,
      memory: h.memory,
      mcpServer: h.mcpServer,
      appSetting: {
        findUnique: h.markerFind,
        create: h.markerCreate,
        updateMany: h.appSetting.updateMany,
      },
      trace: h.trace,
    }),
  );
  for (const model of [h.conversation, h.knowledgeBase, h.memory, h.mcpServer, h.appSetting, h.trace]) {
    model.updateMany.mockClear();
  }
});

describe("backfillLegacyData", () => {
  it("runs once and leaves the global signing key unowned", async () => {
    await backfillLegacyData("user-1");

    expect(h.markerFind).toHaveBeenCalledWith({ where: { id: "legacy-backfill-done" } });
    expect(h.markerCreate).toHaveBeenCalledWith({
      data: { id: "legacy-backfill-done", userId: null, key: "legacy-backfill-done", value: "1" },
    });
    expect(h.appSetting.updateMany).toHaveBeenCalledWith({
      where: { userId: null, NOT: { id: "orrery-signing-key" } },
      data: { userId: "user-1" },
    });
    expect(h.conversation.updateMany).toHaveBeenCalledWith({
      where: { userId: null },
      data: { userId: "user-1" },
    });
  });

  it("skips all backfill work when the global completion marker exists", async () => {
    h.markerFind.mockResolvedValue({ id: "legacy-backfill-done" });
    await backfillLegacyData("user-2");

    expect(h.markerCreate).not.toHaveBeenCalled();
    expect(h.conversation.updateMany).not.toHaveBeenCalled();
    expect(h.appSetting.updateMany).not.toHaveBeenCalled();
  });
});
