/**
 * AI Assistant HTTP surface — mounted at /api/assistant.
 *
 * GET    /sessions                    — list this user's chat sessions.
 * POST   /sessions                    — create a new (empty) chat session.
 * PATCH  /sessions/:sessionId         — rename a chat session.
 * DELETE /sessions/:sessionId         — delete a chat session + its messages.
 * GET    /sessions/:sessionId/history — messages in one session.
 * POST   /chat                        — SSE streaming Claude response, within a session.
 * GET    /suggested                   — 4 contextually-relevant question suggestions.
 * GET    /quota                       — remaining daily quota (drives the input UI).
 * GET    /status                      — { enabled }: whether the feature is on (answers even when off).
 */

import { Router } from 'express';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/authenticate.js';
import { asyncHandler } from '../middleware/validate.js';
import { created, noContent, ok } from '../lib/response.js';
import { UnauthorizedError } from '../lib/errors.js';
import { env } from '../config/env.js';
import { taxYearOf } from '@everypaisa/shared';
import { classifyQuery } from '../ai/queryClassifier.js';
import { buildContext } from '../ai/contextBuilder.js';
import { loadAdvisorContext } from '../ai/userFacts.js';
import { knowledgeForTurn } from '../ai/knowledge/search.js';
import { forget, forgetAll, listMemories, memoryForPrompt } from '../ai/memory.js';
import { CardStreamFilter } from '../ai/cardStream.js';
import {
  streamAssistantResponse,
  parseResponseForCard,
  type HistoryMessage,
} from '../ai/claudeClient.js';
import {
  getConversationHistory,
  hasUsedLockedPreview,
  listSessionMessages,
  saveMessage,
  setMessageFeedback,
  FEEDBACK_NOTE_MAX,
} from '../ai/conversationStore.js';
import {
  assertSessionOwnership,
  createSession,
  deleteSession,
  listSessions,
  renameSession,
  touchSession,
} from '../ai/chatSessions.js';
import { logger } from '../lib/logger.js';
import { checkQuota, refundQuota, reserveQuota } from '../ai/rateLimit.js';
import { computeSuggestedQuestions } from '../ai/suggestedQuestions.js';
import { parseFamilyId } from '../lib/familyHeader.js';
import { acknowledgeAiDisclosure, aiDisclosureStatus } from '../ai/aiDisclosure.js';
import { runAsUser } from '../lib/requestContext.js';

export const aiAssistantRouter = Router();

function assistantEnabled(): boolean {
  return Boolean(env.ANTHROPIC_API_KEY) && env.ENABLE_LLM_INSIGHTS !== 'false';
}

// Whether the assistant is switched on, for the launcher button. Registered
// ahead of the feature-flag preflight below, which 404s everything else when
// the feature is off — the web app showed the button anyway (the feature is
// off by default) and every tap ended in an error.
aiAssistantRouter.get(
  '/status',
  authenticate,
  (_req: Request, res: Response) => {
    ok(res, { enabled: assistantEnabled() });
  },
);

// Preflight to feature flag. When disabled, the router mounts but every
// other endpoint 404s.
aiAssistantRouter.use((req, res, next) => {
  if (assistantEnabled()) {
    next();
    return;
  }
  res.status(404).json({ success: false, error: 'ai_assistant_disabled' });
});

aiAssistantRouter.use(authenticate);
// No router-level plan gate: /quota, /suggested, /sessions and session
// history must stay reachable for FREE users so the panel can render
// the full interactive experience (teaser prompts, session list, a real
// "send" that appears to generate a response) before revealing it's
// locked. Only /chat — the endpoint that actually costs money — is
// gated, via checkQuota's tier_locked branch below (dailyLimitFor
// ('FREE') = 0 in rateLimit.ts). The frontend never calls /chat for a
// locked user in the first place (see useAIAssistant's sendMessage),
// but this is the defense-in-depth backstop.

function callerId(req: Request): string {
  if (!req.user) throw new UnauthorizedError();
  return req.user.id;
}

/**
 * The person at the keyboard, who pays for and is shown the assistant.
 *
 * While managing a family member (X-Act-As), authenticate() makes req.user the
 * managed profile and keeps the manager in req.actor. The chat's DATA follows
 * req.user like every other data route — sessions, history and the portfolio
 * the answer is built from are the profile's, which the manager can already
 * open while acting, so nothing new becomes readable. The daily quota and the
 * AI-use notice follow the manager instead: the profile sits on FREE in the
 * database, so counting against it would lock the manager out of a feature
 * they pay for (resolveActAs: "features follow the person paying"), and the
 * SEBI notice must be accepted by whoever is actually reading the answers.
 */
function payerId(req: Request): string {
  return req.actor?.id ?? callerId(req);
}

/**
 * Run a quota read/write as `id`. AiUsage is RLS-scoped, and while acting the
 * ambient context is the profile — the manager's usage row is invisible to it.
 */
function asPayer<T>(id: string, fn: () => Promise<T>): Promise<T> {
  return runAsUser(id, fn);
}

const chatSchema = z.object({
  message: z.string().min(1).max(2000),
  sessionId: z.string().min(1),
});

const disclosureAckSchema = z.object({
  version: z.string().min(1).max(40),
});

const renameSchema = z.object({
  title: z.string().min(1).max(200),
});

const feedbackSchema = z.object({
  rating: z.union([z.literal(1), z.literal(-1), z.null()]),
  note: z.string().max(FEEDBACK_NOTE_MAX).nullish(),
});

aiAssistantRouter.get(
  '/quota',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = callerId(req);
    const payer = payerId(req);
    const quota = await asPayer(payer, () => checkQuota(payer));
    // Only worth the extra query when it's actually relevant — a paid
    // user's quota response doesn't need it.
    const previewUsed = quota.reason === 'tier_locked' ? await hasUsedLockedPreview(userId) : false;
    ok(res, { ...quota, previewUsed });
  }),
);

// The AI-use notice (SEBI IA Regulations 15(14), 18(9)): the panel shows it
// until the client accepts the current version, and /chat refuses until then.
aiAssistantRouter.get(
  '/disclosure',
  asyncHandler(async (req: Request, res: Response) => {
    ok(res, await aiDisclosureStatus(payerId(req)));
  }),
);

aiAssistantRouter.post(
  '/disclosure/ack',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = disclosureAckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: parsed.error.message });
      return;
    }
    await acknowledgeAiDisclosure(payerId(req), parsed.data.version, req);
    noContent(res);
  }),
);

aiAssistantRouter.get(
  '/sessions',
  asyncHandler(async (req: Request, res: Response) => {
    ok(res, await listSessions(callerId(req)));
  }),
);

aiAssistantRouter.post(
  '/sessions',
  asyncHandler(async (req: Request, res: Response) => {
    const session = await createSession(callerId(req), parseFamilyId(req) ?? null);
    created(res, session);
  }),
);

aiAssistantRouter.patch(
  '/sessions/:sessionId',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = renameSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: parsed.error.message });
      return;
    }
    const session = await renameSession(
      callerId(req),
      req.params.sessionId as string,
      parsed.data.title,
    );
    ok(res, session);
  }),
);

aiAssistantRouter.delete(
  '/sessions/:sessionId',
  asyncHandler(async (req: Request, res: Response) => {
    await deleteSession(callerId(req), req.params.sessionId as string);
    noContent(res);
  }),
);

aiAssistantRouter.get(
  '/sessions/:sessionId/history',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = callerId(req);
    const sessionId = req.params.sessionId as string;
    await assertSessionOwnership(userId, sessionId);
    ok(res, await listSessionMessages(sessionId));
  }),
);

aiAssistantRouter.post(
  '/messages/:messageId/feedback',
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = feedbackSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: parsed.error.message });
      return;
    }
    const found = await setMessageFeedback(
      callerId(req),
      req.params.messageId as string,
      parsed.data.rating,
      parsed.data.note ?? null,
    );
    if (!found) {
      res.status(404).json({ success: false, error: 'Answer not found' });
      return;
    }
    noContent(res);
  }),
);

// What the assistant remembers about the caller, with the means to see and delete it.
aiAssistantRouter.get(
  '/memory',
  asyncHandler(async (req: Request, res: Response) => {
    ok(res, await listMemories(callerId(req)));
  }),
);

aiAssistantRouter.delete(
  '/memory/:memoryId',
  asyncHandler(async (req: Request, res: Response) => {
    if (!(await forget(callerId(req), req.params.memoryId as string))) {
      res.status(404).json({ success: false, error: 'Memory not found' });
      return;
    }
    noContent(res);
  }),
);

aiAssistantRouter.delete(
  '/memory',
  asyncHandler(async (req: Request, res: Response) => {
    await forgetAll(callerId(req));
    noContent(res);
  }),
);

aiAssistantRouter.get(
  '/suggested',
  asyncHandler(async (req: Request, res: Response) => {
    ok(res, await computeSuggestedQuestions(callerId(req)));
  }),
);

aiAssistantRouter.post('/chat', async (req: Request, res: Response) => {
  // Set once a message is reserved, cleared once output starts; a failure in
  // between gives the reservation back.
  let reservedFor: string | null = null;
  const refundReservation = async (): Promise<void> => {
    if (!reservedFor) return;
    const id = reservedFor;
    reservedFor = null;
    try {
      await asPayer(id, () => refundQuota(id));
    } catch (err) {
      // The request already failed; a lost refund only costs the user one
      // message of today's allowance, so log it rather than mask the error.
      logger.warn({ err, userId: id }, '[ai.quota] refund failed');
    }
  };
  try {
    if (!req.user) throw new UnauthorizedError();
    const userId = req.user.id;
    const payer = payerId(req);
    const familyId = parseFamilyId(req) ?? null;
    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, error: parsed.error.message });
      return;
    }
    const { message, sessionId } = parsed.data;
    await assertSessionOwnership(userId, sessionId);

    if (!(await aiDisclosureStatus(payer)).acknowledged) {
      res.status(409).json({
        success: false,
        error: 'ai_disclosure_required',
        message: 'Please read and accept how we use AI in advice before asking a question.',
      });
      return;
    }

    const quota = await asPayer(payer, () => checkQuota(payer));
    if (!quota.allowed) {
      if (quota.reason === 'tier_locked') {
        // FREE tier gets exactly one real (but unbilled) preview, ever —
        // enforced here server-side via hasUsedLockedPreview, not just the
        // frontend's localStorage flag, so it can't be dodged by clearing
        // storage, using a different browser, or a fresh login. Persist the
        // real user message + a synthetic empty ASSISTANT row marked
        // `locked`, with no Claude call and no usage increment, so on
        // reload the exchange is still there — rendered as a blurred
        // "upgrade to unlock" placeholder from the persisted flag, not a
        // client-only simulation.
        if (await hasUsedLockedPreview(userId)) {
          res.status(403).json({
            success: false,
            error: 'tier_locked',
            message: 'The AI Assistant requires a paid plan. Upgrade to unlock.',
            used: quota.used,
            limit: quota.limit,
            resetsAt: quota.resetsAt,
          });
          return;
        }

        const classified = classifyQuery(message);
        await saveMessage({
          userId,
          sessionId,
          role: 'user',
          content: message,
          queryIntent: classified.intent,
          familyId,
        });
        await touchSession(sessionId, message);
        await saveMessage({
          userId,
          sessionId,
          role: 'assistant',
          content: '',
          queryIntent: classified.intent,
          familyId,
          locked: true,
        });
        await touchSession(sessionId);

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();
        res.write(`data: ${JSON.stringify({ type: 'locked' })}\n\n`);
        res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
        res.end();
        return;
      }
      res.status(429).json({
        success: false,
        error: quota.reason,
        message: `You've hit the daily limit of ${quota.limit} questions. Resets tomorrow.`,
        used: quota.used,
        limit: quota.limit,
        resetsAt: quota.resetsAt,
      });
      return;
    }

    // Take this message from the allowance now, before any work: the check
    // above alone let parallel requests all through (F9). Given back only if
    // the request fails before the assistant produced anything.
    if (!(await asPayer(payer, () => reserveQuota(payer, quota.limit)))) {
      res.status(429).json({
        success: false,
        error: 'daily_cap',
        message: `You've hit the daily limit of ${quota.limit} questions. Resets tomorrow.`,
        used: quota.limit,
        limit: quota.limit,
        resetsAt: quota.resetsAt,
      });
      return;
    }
    reservedFor = payer;

    // Persist the user's turn BEFORE calling Claude so we always have a
    // record even if Claude errors mid-stream.
    const classified = classifyQuery(message);
    const context = await buildContext(userId, familyId, classified);
    const history: HistoryMessage[] = await getConversationHistory(sessionId, 10);
    // The adviser's view of the client (cached a few minutes per user) and
    // the library passages that fit this question — both in-process.
    const advisorCtx = await loadAdvisorContext(userId, {
      familyId,
      readableUserIds: context.scope.readableUserIds,
      profile: context.userProfile as unknown as Record<string, unknown>,
    });
    const knowledge = knowledgeForTurn(message);
    const memoryText = memoryForPrompt(await listMemories(userId));

    await saveMessage({
      userId,
      sessionId,
      role: 'user',
      content: message,
      queryIntent: classified.intent,
      familyId,
    });
    // Sets the session's title from this message the first time it has
    // one (still "New chat" otherwise) and bumps sort order.
    await touchSession(sessionId, message);

    // SSE headers.
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const send = (payload: Record<string, unknown>): void => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    let fullResponse = '';
    // The card arrives as its own event; its raw JSON never streams as text.
    const cardFilter = new CardStreamFilter();
    try {
      for await (const chunk of streamAssistantResponse(
        userId,
        message,
        context,
        history,
        {
          factsText: advisorCtx.text,
          facts: advisorCtx.facts,
          financialYear: taxYearOf(new Date().toISOString().slice(0, 10)),
          knowledge,
          memoryText: memoryText,
        },
        async (result) => {
          const { cleanText, card } = parseResponseForCard(result.fullText);
          // The advice record: what the adviser saw and relied on, so any
          // answer can be reconstructed later.
          const snapshot = {
            ...context,
            advisor: {
              model: result.model,
              userFacts: advisorCtx.text,
              toolsUsed: result.toolsUsed,
              knowledgeIds: result.knowledgeIds,
              trace: {
                route: result.route,
                toolCalls: result.toolCalls,
                rounds: result.rounds,
                latencyMs: result.latencyMs,
                stopReason: result.stopReason,
                tokens: {
                  input: result.inputTokens,
                  output: result.outputTokens,
                  cacheRead: result.cacheReadTokens,
                },
                costInr: result.costInr,
                guard: result.guard,
              },
            },
          };
          const savedId = await saveMessage({
            userId,
            sessionId,
            role: 'assistant',
            content: cleanText,
            queryIntent: classified.intent,
            contextSnapshot: snapshot as unknown as Record<string, unknown>,
            cardData: card as unknown as Record<string, unknown> | null,
            familyId,
          });
          await touchSession(sessionId);
          if (card) {
            send({ type: 'card', data: card });
          }
          // The stored row's id, so the client can rate this answer.
          send({ type: 'saved', messageId: savedId });
        },
      )) {
        fullResponse += chunk;
        reservedFor = null; // an answer is coming: the message counts
        const visible = cardFilter.push(chunk);
        if (visible) send({ type: 'token', content: visible });
      }
      const rest = cardFilter.flush();
      if (rest) send({ type: 'token', content: rest });
      send({ type: 'done' });
    } catch (err) {
      await refundReservation();
      const message = err instanceof Error ? err.message : 'stream_error';
      send({ type: 'error', message });
    } finally {
      res.end();
    }
    void fullResponse;
  } catch (err) {
    await refundReservation();
    if (!res.headersSent) {
      const message = err instanceof Error ? err.message : 'assistant_error';
      res.status(500).json({ success: false, error: message });
    } else {
      res.end();
    }
  }
});
