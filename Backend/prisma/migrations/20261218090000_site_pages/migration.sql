CREATE TABLE "site_pages" (
  "slug" TEXT PRIMARY KEY,
  "content" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
