-- Books for the adviser library, ingested from PDFs. Global reference data (no userId).
CREATE TABLE "LibraryBook" (
  "id" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "author" TEXT NOT NULL,
  "year" INTEGER,
  "edition" TEXT,
  "topics" TEXT[],
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "chunkCount" INTEGER NOT NULL DEFAULT 0,
  "textHash" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LibraryBook_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LibraryBook_sourceId_key" ON "LibraryBook"("sourceId");

CREATE TABLE "LibraryChunk" (
  "id" TEXT NOT NULL,
  "bookId" TEXT NOT NULL,
  "entryId" TEXT NOT NULL,
  "ord" INTEGER NOT NULL,
  "heading" TEXT,
  "page" INTEGER NOT NULL,
  "text" TEXT NOT NULL,
  "tsv" tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce("heading", '') || ' ' || "text")) STORED,
  CONSTRAINT "LibraryChunk_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "LibraryChunk_entryId_key" ON "LibraryChunk"("entryId");
CREATE UNIQUE INDEX "LibraryChunk_bookId_ord_key" ON "LibraryChunk"("bookId", "ord");
CREATE INDEX "LibraryChunk_tsv_idx" ON "LibraryChunk" USING GIN ("tsv");
ALTER TABLE "LibraryChunk" ADD CONSTRAINT "LibraryChunk_bookId_fkey"
  FOREIGN KEY ("bookId") REFERENCES "LibraryBook"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The app only reads the shelf; the ingest script writes it with the owner connection.
GRANT SELECT ON "LibraryBook", "LibraryChunk" TO portfolioos_app;
