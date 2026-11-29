-- AlterTable
ALTER TABLE "Feedback" ADD COLUMN "comment" TEXT;

-- CreateTable
CREATE TABLE "MessageEval" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "messageId" TEXT NOT NULL,
    "promptMessageId" TEXT,
    "traceId" TEXT,
    "useCase" TEXT,
    "difficulty" INTEGER,
    "needsCodeExecution" BOOLEAN,
    "usedCodeExecution" BOOLEAN NOT NULL DEFAULT false,
    "choice" TEXT,
    "issueType" TEXT,
    "correctnessScore" REAL,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "labelModel" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MessageEval_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MessageEval_traceId_fkey" FOREIGN KEY ("traceId") REFERENCES "Trace" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "MessageEval_messageId_key" ON "MessageEval"("messageId");

-- CreateIndex
CREATE INDEX "MessageEval_traceId_idx" ON "MessageEval"("traceId");
