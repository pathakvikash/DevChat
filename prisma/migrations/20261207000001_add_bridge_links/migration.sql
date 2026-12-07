-- CreateTable
CREATE TABLE "BridgeLink" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "driving" TEXT NOT NULL DEFAULT '[]',
    "lastSeenAt" DATETIME,
    "revokedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BridgeLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DesktopJob" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "linkId" TEXT,
    "result" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "DesktopJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "BridgeLink_tokenHash_key" ON "BridgeLink"("tokenHash");

-- CreateIndex
CREATE INDEX "BridgeLink_userId_idx" ON "BridgeLink"("userId");

-- CreateIndex
CREATE INDEX "DesktopJob_userId_state_createdAt_idx" ON "DesktopJob"("userId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "DesktopJob_runId_role_createdAt_idx" ON "DesktopJob"("runId", "role", "createdAt");
