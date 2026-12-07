-- CreateTable
CREATE TABLE "BridgeLink" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "driving" TEXT NOT NULL DEFAULT '[]',
    "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BridgeLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DesktopJob" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "linkId" TEXT,
    "result" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DesktopJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BridgeLink_tokenHash_key" ON "BridgeLink"("tokenHash");

-- CreateIndex
CREATE INDEX "BridgeLink_userId_idx" ON "BridgeLink"("userId");

-- CreateIndex
CREATE INDEX "DesktopJob_userId_state_createdAt_idx" ON "DesktopJob"("userId", "state", "createdAt");

-- CreateIndex
CREATE INDEX "DesktopJob_runId_role_createdAt_idx" ON "DesktopJob"("runId", "role", "createdAt");

-- AddForeignKey
ALTER TABLE "BridgeLink" ADD CONSTRAINT "BridgeLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DesktopJob" ADD CONSTRAINT "DesktopJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
