-- Atomic persistent API budget counters (global day/month + per-user day)
CREATE TABLE IF NOT EXISTS "api_budget_counters" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "tokensIn" INTEGER NOT NULL DEFAULT 0,
    "tokensOut" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_budget_counters_pkey" PRIMARY KEY ("key")
);
