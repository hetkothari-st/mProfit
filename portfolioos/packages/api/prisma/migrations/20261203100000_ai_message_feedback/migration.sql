-- Client feedback on assistant answers: thumbs up/down plus an optional note.
ALTER TABLE "AiConversation" ADD COLUMN "feedbackRating" INTEGER;
ALTER TABLE "AiConversation" ADD COLUMN "feedbackNote" TEXT;
ALTER TABLE "AiConversation" ADD COLUMN "feedbackAt" TIMESTAMP(3);
CREATE INDEX "AiConversation_feedbackRating_feedbackAt_idx" ON "AiConversation"("feedbackRating", "feedbackAt");
