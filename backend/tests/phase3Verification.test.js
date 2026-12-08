import test from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import {
  VERIFICATION_STATES,
  VerificationError,
  decideVerificationOutcome,
  getVerificationSessionById,
  sanitizeSessionForViewer,
  scoreDeterministicAnswers,
  startVerificationSession,
  submitVerificationAnswers,
  validateGeneratedQuestions,
} from "../agents/ownershipVerificationAgent.js";
import { createRateLimiter } from "../middleware/rateLimitMiddleware.js";
import { FIRESTORE_COLLECTIONS } from "../config/firestore.js";

/**
 * In-memory transactional Firestore stub for integration tests.
 */
function createInMemoryFirestore(seed = {}) {
  const store = new Map();
  for (const [colName, docs] of Object.entries(seed)) {
    const colMap = new Map();
    for (const [id, data] of Object.entries(docs)) {
      colMap.set(id, structuredClone(data));
    }
    store.set(colName, colMap);
  }

  function getColMap(name) {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  }

  function makeDocRef(colName, docId) {
    return {
      id: docId,
      async get() {
        const col = getColMap(colName);
        const val = col.get(docId);
        return {
          exists: val !== undefined,
          id: docId,
          ref: makeDocRef(colName, docId),
          data: () => (val !== undefined ? structuredClone(val) : undefined),
        };
      },
      async set(payload, opts = {}) {
        const col = getColMap(colName);
        const existing = col.get(docId);
        if (opts.merge && existing) {
          col.set(docId, { ...existing, ...structuredClone(payload) });
        } else {
          col.set(docId, structuredClone(payload));
        }
      },
    };
  }

  const db = {
    collection(colName) {
      return {
        doc(docId) {
          return makeDocRef(colName, docId);
        },
        where(field, op, value) {
          const filters = [{ field, op, value }];
          const query = {
            where(f2, o2, v2) {
              filters.push({ field: f2, op: o2, value: v2 });
              return query;
            },
            async get() {
              const col = getColMap(colName);
              const docs = [];
              for (const [id, data] of col.entries()) {
                const match = filters.every(
                  (f) => f.op === "==" && data[f.field] === f.value
                );
                if (match) {
                  docs.push({
                    id,
                    ref: makeDocRef(colName, id),
                    data: () => structuredClone(data),
                  });
                }
              }
              return { docs };
            },
          };
          return query;
        },
      };
    },
    async runTransaction(fn) {
      const staged = [];
      const tx = {
        async get(ref) {
          return ref.get();
        },
        set(ref, payload, opts) {
          staged.push({ ref, payload, opts });
        },
      };
      const result = await fn(tx);
      for (const op of staged) {
        await op.ref.set(op.payload, op.opts);
      }
      return result;
    },
  };

  return { db, store };
}

function createFixtureDeps({
  finderId = "finder-1",
  claimantId = "claimant-1",
  geminiFn,
  nowMsFn = () => 1_700_000_000_000,
  seedMatches = true,
} = {}) {
  const matchId = "match-100";
  const foundReportId = "found-200";
  const lostReportId = "lost-300";

  const seed = seedMatches
    ? {
        [FIRESTORE_COLLECTIONS.AI_MATCHES]: {
          [matchId]: {
            category: "electronics",
            lostReportId,
            foundReportId,
            score: 0.88,
            matchedFields: ["brand", "color"],
          },
        },
      }
    : {};

  const { db, store } = createInMemoryFirestore(seed);

  const reports = {
    [foundReportId]: {
      _id: foundReportId,
      userId: finderId,
      reportType: "found",
      itemName: "iPhone 14",
      description: "Found near library with cracked bottom corner and sticker",
      location: "Main Library",
      brand: "Apple",
      model: "iPhone 14",
      lock: "Blue mountain wallpaper",
      skins: "NASA sticker on back",
    },
    [lostReportId]: {
      _id: lostReportId,
      userId: claimantId,
      reportType: "lost",
      itemName: "iPhone 14",
      description: "Lost my black Apple phone near library",
      location: "Main Library",
      brand: "Apple",
    },
  };

  const analyses = {
    [foundReportId]: {
      status: "completed",
      analysis: {
        itemType: "smartphone",
        summary: "Black smartphone with NASA sticker and cracked bottom-left glass.",
        primaryColors: ["black"],
        secondaryColors: ["blue"],
        brandOrMaker: "Apple",
        modelOrEdition: "iPhone 14",
        materials: ["glass", "aluminum"],
        distinctiveMarks: [
          "NASA sticker on back",
          "Crack on bottom-left corner",
        ],
        condition: "worn",
        extractedText: ["NASA"],
        semanticTags: ["iphone", "smartphone", "sticker"],
        locationHints: ["main library"],
        confidence: 0.91,
        imageAnalyzed: true,
        analysisMode: "multimodal",
      },
    },
    [lostReportId]: {
      status: "completed",
      analysis: {
        itemType: "smartphone",
        summary: "Black Apple phone.",
        primaryColors: ["black"],
        secondaryColors: [],
        brandOrMaker: "Apple",
        modelOrEdition: "iPhone 14",
        materials: ["glass"],
        distinctiveMarks: [],
        condition: "unknown",
        extractedText: [],
        semanticTags: ["iphone"],
        locationHints: ["library"],
        confidence: 0.7,
        imageAnalyzed: false,
        analysisMode: "text_only",
      },
    },
  };

  const defaultQuestions = {
    questions: [
      {
        id: "q1",
        prompt: "What sticker or decal is on the back of the device?",
        category: "distinctive_mark",
        expectedAnswer: "NASA sticker",
        acceptableVariants: ["NASA", "space sticker"],
        evidenceSource: "skins",
        weight: 3,
      },
      {
        id: "q2",
        prompt: "Describe the lock screen image on the phone.",
        category: "hidden_detail",
        expectedAnswer: "Blue mountain wallpaper",
        acceptableVariants: ["mountain wallpaper", "blue mountains"],
        evidenceSource: "lock",
        weight: 2,
      },
      {
        id: "q3",
        prompt: "Where is any physical damage located on the screen or body?",
        category: "distinctive_mark",
        expectedAnswer: "Bottom left corner crack",
        acceptableVariants: ["cracked bottom left", "bottom-left corner"],
        evidenceSource: "distinctiveMarks",
        weight: 2,
      },
    ],
  };

  const deps = {
    isFirebaseConfigured: () => true,
    isGeminiConfigured: () => true,
    requireFirestore: () => db,
    findReportByCategoryAndId: async (_cat, id) => ({
      category: "electronics",
      report: reports[id] || null,
    }),
    getStoredVisionAnalysis: async (_cat, id) => analyses[id] || null,
    generateStructuredJson: geminiFn || (async () => defaultQuestions),
    nowMs: nowMsFn,
  };

  return { deps, db, store, matchId, finderId, claimantId };
}

// ---------------------------------------------------------------------------
// TESTS
// ---------------------------------------------------------------------------

test("validateGeneratedQuestions rejects prompts that leak expected answers", () => {
  assert.throws(
    () =>
      validateGeneratedQuestions({
        questions: [
          {
            id: "q1",
            prompt: "Does the phone have a NASA sticker on the back?",
            category: "distinctive_mark",
            expectedAnswer: "NASA sticker",
            acceptableVariants: [],
            evidenceSource: "skins",
            weight: 2,
          },
          {
            id: "q2",
            prompt: "What color is the case?",
            category: "attribute",
            expectedAnswer: "Red",
            acceptableVariants: [],
            evidenceSource: "color",
            weight: 1,
          },
          {
            id: "q3",
            prompt: "Where was the scuff located?",
            category: "distinctive_mark",
            expectedAnswer: "Top right",
            acceptableVariants: [],
            evidenceSource: "marks",
            weight: 1,
          },
        ],
      }),
    (err) => err instanceof VerificationError && err.code === "QUESTION_LEAKED_ANSWER"
  );
});

test("authorization forbids owner self-verification and unrelated third parties", async () => {
  const { deps, matchId, finderId, claimantId } = createFixtureDeps();

  // Found-report owner cannot start verification as claimant
  await assert.rejects(
    () => startVerificationSession({ matchId, userId: finderId }, deps),
    (err) =>
      err instanceof VerificationError &&
      err.statusCode === 403 &&
      err.code === "OWNER_CANNOT_VERIFY_AS_CLAIMANT"
  );

  // Unrelated third party cannot start verification
  await assert.rejects(
    () => startVerificationSession({ matchId, userId: "intruder-999" }, deps),
    (err) =>
      err instanceof VerificationError &&
      err.statusCode === 403 &&
      err.code === "UNAUTHORIZED_CLAIMANT"
  );

  // Same user owning both reports cannot self-verify
  const selfFixture = createFixtureDeps({
    finderId: "same-user",
    claimantId: "same-user",
  });
  await assert.rejects(
    () =>
      startVerificationSession(
        { matchId: selfFixture.matchId, userId: "same-user" },
        selfFixture.deps
      ),
    (err) =>
      err instanceof VerificationError &&
      err.statusCode === 403 &&
      err.code === "SELF_VERIFICATION_FORBIDDEN"
  );

  // Start valid session as claimant
  const started = await startVerificationSession(
    { matchId, userId: claimantId },
    deps
  );
  assert.equal(started.created, true);
  assert.equal(started.session.status, VERIFICATION_STATES.PENDING);
  assert.equal("expectedAnswers" in started.session, false);
  assert.equal("privateEvidenceSnapshot" in started.session, false);

  // Intruder cannot read session
  await assert.rejects(
    () =>
      getVerificationSessionById(
        { sessionId: started.session.sessionId, userId: "intruder-999" },
        deps
      ),
    (err) => err instanceof VerificationError && err.statusCode === 403
  );

  // Found-report owner CAN read non-secret status, but CANNOT submit answers
  const ownerRead = await getVerificationSessionById(
    { sessionId: started.session.sessionId, userId: finderId },
    deps
  );
  assert.equal(ownerRead.sessionId, started.session.sessionId);
  assert.equal("expectedAnswers" in ownerRead, false);

  await assert.rejects(
    () =>
      submitVerificationAnswers(
        {
          sessionId: started.session.sessionId,
          userId: finderId,
          answers: {
            q1: "NASA sticker",
            q2: "Blue mountain wallpaper",
            q3: "Bottom left corner crack",
          },
        },
        deps
      ),
    (err) => err instanceof VerificationError && err.statusCode === 403
  );
});

test("successful verification passes without exposing secrets or declaring recovery", async () => {
  let callIndex = 0;
  const { deps, matchId, claimantId } = createFixtureDeps({
    geminiFn: async () => {
      callIndex++;
      if (callIndex === 1) {
        return {
          questions: [
            {
              id: "q1",
              prompt: "What sticker or decal is on the back of the device?",
              category: "distinctive_mark",
              expectedAnswer: "NASA sticker",
              acceptableVariants: ["NASA"],
              evidenceSource: "skins",
              weight: 3,
            },
            {
              id: "q2",
              prompt: "Describe the lock screen image on the phone.",
              category: "hidden_detail",
              expectedAnswer: "Blue mountain wallpaper",
              acceptableVariants: ["mountain wallpaper"],
              evidenceSource: "lock",
              weight: 2,
            },
            {
              id: "q3",
              prompt: "Where is any physical damage located?",
              category: "distinctive_mark",
              expectedAnswer: "Bottom left corner crack",
              acceptableVariants: ["bottom left crack"],
              evidenceSource: "distinctiveMarks",
              weight: 2,
            },
          ],
        };
      }
      return {
        assessments: [
          { questionId: "q1", verdict: "match", score: 0.95, evasiveOrNonAnswer: false },
          { questionId: "q2", verdict: "match", score: 0.9, evasiveOrNonAnswer: false },
          { questionId: "q3", verdict: "match", score: 0.92, evasiveOrNonAnswer: false },
        ],
      };
    },
  });

  const { session } = await startVerificationSession(
    { matchId, userId: claimantId },
    deps
  );

  const result = await submitVerificationAnswers(
    {
      sessionId: session.sessionId,
      userId: claimantId,
      submissionId: "sub-ok-1",
      answers: [
        { questionId: "q1", answer: "It has a NASA sticker" },
        { questionId: "q2", answer: "Blue mountain wallpaper" },
        { questionId: "q3", answer: "Crack at the bottom left corner" },
      ],
    },
    deps
  );

  assert.equal(result.status, VERIFICATION_STATES.PASSED);
  assert.equal(result.recoveryStatus, "not_confirmed");
  assert.equal("expectedAnswers" in result, false);
  assert.equal("evaluationMeta" in result, false);
  assert.equal("privateEvidenceSnapshot" in result, false);
});

test("never lets Gemini alone pass verification without deterministic grounding", () => {
  const expected = [
    {
      questionId: "q1",
      expectedAnswer: "Serial 8842",
      acceptableVariants: ["8842"],
      weight: 3,
    },
  ];
  const det = scoreDeterministicAnswers(
    expected,
    new Map([["q1", "some shiny silver tag"]])
  );
  assert.equal(det.hasIdentifierMismatch, true);

  const outcome = decideVerificationOutcome({
    deterministicScore: det.deterministicScore,
    hasIdentifierMismatch: det.hasIdentifierMismatch,
    semanticScore: 0.95, // Even if Gemini returns high score
    strongMatchCount: 1,
    questionCount: 1,
    evasiveDetected: false,
    attemptsRemaining: 3,
  });

  assert.notEqual(outcome.nextStatus, VERIFICATION_STATES.PASSED);
});

test("incorrect answers decrement attempts, repeated answers are blocked, and 3 failures lock session", async () => {
  let callIndex = 0;
  const { deps, matchId, claimantId } = createFixtureDeps({
    geminiFn: async () => {
      callIndex++;
      if (callIndex === 1) {
        return {
          questions: [
            {
              id: "q1",
              prompt: "What sticker is on the back?",
              category: "distinctive_mark",
              expectedAnswer: "NASA sticker",
              acceptableVariants: [],
              evidenceSource: "skins",
              weight: 3,
            },
            {
              id: "q2",
              prompt: "Describe the lock screen image.",
              category: "hidden_detail",
              expectedAnswer: "Blue mountain wallpaper",
              acceptableVariants: [],
              evidenceSource: "lock",
              weight: 2,
            },
            {
              id: "q3",
              prompt: "Where is any physical damage located?",
              category: "distinctive_mark",
              expectedAnswer: "Bottom left corner crack",
              acceptableVariants: [],
              evidenceSource: "distinctiveMarks",
              weight: 2,
            },
          ],
        };
      }
      return {
        assessments: [
          { questionId: "q1", verdict: "mismatch", score: 0.05, evasiveOrNonAnswer: false },
          { questionId: "q2", verdict: "mismatch", score: 0.05, evasiveOrNonAnswer: false },
          { questionId: "q3", verdict: "mismatch", score: 0.05, evasiveOrNonAnswer: false },
        ],
      };
    },
  });

  const { session } = await startVerificationSession(
    { matchId, userId: claimantId },
    deps
  );

  // Attempt 1 (wrong) -> 2 remaining
  const r1 = await submitVerificationAnswers(
    {
      sessionId: session.sessionId,
      userId: claimantId,
      submissionId: "sub-1",
      answers: { q1: "apple logo", q2: "cat photo", q3: "no damage" },
    },
    deps
  );
  assert.equal(r1.status, VERIFICATION_STATES.PENDING);
  assert.equal(r1.attemptsRemaining, 2);

  // Replay with same submissionId blocked
  await assert.rejects(
    () =>
      submitVerificationAnswers(
        {
          sessionId: session.sessionId,
          userId: claimantId,
          submissionId: "sub-1",
          answers: { q1: "different", q2: "different", q3: "different" },
        },
        deps
      ),
    (err) => err instanceof VerificationError && err.code === "REPLAY_DETECTED"
  );

  // Repeated identical answers with new submissionId blocked
  await assert.rejects(
    () =>
      submitVerificationAnswers(
        {
          sessionId: session.sessionId,
          userId: claimantId,
          submissionId: "sub-2",
          answers: { q1: "Apple Logo", q2: "Cat photo!", q3: "No damage." },
        },
        deps
      ),
    (err) =>
      err instanceof VerificationError &&
      err.code === "REPEATED_ANSWER_SUBMISSION"
  );

  // Attempt 2 (wrong) -> 1 remaining
  const r2 = await submitVerificationAnswers(
    {
      sessionId: session.sessionId,
      userId: claimantId,
      submissionId: "sub-3",
      answers: { q1: "nike decal", q2: "beach sunset", q3: "top edge scratch" },
    },
    deps
  );
  assert.equal(r2.attemptsRemaining, 1);

  // Attempt 3 (wrong) -> 0 remaining -> failed
  const r3 = await submitVerificationAnswers(
    {
      sessionId: session.sessionId,
      userId: claimantId,
      submissionId: "sub-4",
      answers: { q1: "batman", q2: "solid black", q3: "back glass shattered" },
    },
    deps
  );
  assert.equal(r3.attemptsRemaining, 0);
  assert.equal(r3.status, VERIFICATION_STATES.FAILED);

  // Attempt 4 rejected as finalized
  await assert.rejects(
    () =>
      submitVerificationAnswers(
        {
          sessionId: session.sessionId,
          userId: claimantId,
          submissionId: "sub-5",
          answers: { q1: "NASA sticker", q2: "Blue mountain", q3: "bottom left" },
        },
        deps
      ),
    (err) => err instanceof VerificationError && err.code === "SESSION_FINALIZED"
  );
});

test("expired verification session rejects answers with 410 and updates state", async () => {
  let now = 1_700_000_000_000;
  const { deps, matchId, claimantId } = createFixtureDeps({
    nowMsFn: () => now,
  });

  const { session } = await startVerificationSession(
    { matchId, userId: claimantId },
    deps
  );

  // Advance clock past 30 min TTL
  now += 40 * 60_000;

  await assert.rejects(
    () =>
      submitVerificationAnswers(
        {
          sessionId: session.sessionId,
          userId: claimantId,
          answers: { q1: "NASA", q2: "mountain", q3: "bottom left" },
        },
        deps
      ),
    (err) =>
      err instanceof VerificationError &&
      err.statusCode === 410 &&
      err.code === "SESSION_EXPIRED"
  );

  const fetched = await getVerificationSessionById(
    { sessionId: session.sessionId, userId: claimantId },
    deps
  );
  assert.equal(fetched.status, VERIFICATION_STATES.EXPIRED);
  assert.equal(fetched.attemptsRemaining, 0);
});

test("concurrent answer submissions are blocked by transactional evaluation lock", async () => {
  let callIndex = 0;
  const { deps, matchId, claimantId } = createFixtureDeps({
    geminiFn: async () => {
      callIndex++;
      if (callIndex === 1) {
        return {
          questions: [
            {
              id: "q1",
              prompt: "What sticker is on the back?",
              category: "distinctive_mark",
              expectedAnswer: "NASA sticker",
              acceptableVariants: [],
              evidenceSource: "skins",
              weight: 2,
            },
            {
              id: "q2",
              prompt: "Describe the lock screen image.",
              category: "hidden_detail",
              expectedAnswer: "Blue mountain wallpaper",
              acceptableVariants: [],
              evidenceSource: "lock",
              weight: 2,
            },
            {
              id: "q3",
              prompt: "Where is any physical damage located?",
              category: "distinctive_mark",
              expectedAnswer: "Bottom left corner crack",
              acceptableVariants: [],
              evidenceSource: "distinctiveMarks",
              weight: 2,
            },
          ],
        };
      }
      // Simulate slow Gemini call so second request overlaps
      await new Promise((r) => setTimeout(r, 80));
      return {
        assessments: [
          { questionId: "q1", verdict: "match", score: 0.95, evasiveOrNonAnswer: false },
          { questionId: "q2", verdict: "match", score: 0.95, evasiveOrNonAnswer: false },
          { questionId: "q3", verdict: "match", score: 0.95, evasiveOrNonAnswer: false },
        ],
      };
    },
  });

  const { session } = await startVerificationSession(
    { matchId, userId: claimantId },
    deps
  );

  const [res1, res2] = await Promise.allSettled([
    submitVerificationAnswers(
      {
        sessionId: session.sessionId,
        userId: claimantId,
        submissionId: "c1",
        answers: {
          q1: "NASA sticker",
          q2: "Blue mountain wallpaper",
          q3: "Bottom left corner crack",
        },
      },
      deps
    ),
    submitVerificationAnswers(
      {
        sessionId: session.sessionId,
        userId: claimantId,
        submissionId: "c2",
        answers: {
          q1: "NASA space sticker",
          q2: "Mountain wallpaper",
          q3: "Cracked corner",
        },
      },
      deps
    ),
  ]);

  const fulfilled = [res1, res2].filter((r) => r.status === "fulfilled");
  const rejected = [res1, res2].filter((r) => r.status === "rejected");

  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, "CONCURRENT_SUBMISSION");
  assert.equal(rejected[0].reason.statusCode, 409);
});

test("unavailable Gemini or Firestore never fabricates verification", async () => {
  const noGeminiDeps = createFixtureDeps();
  noGeminiDeps.deps.isGeminiConfigured = () => false;

  await assert.rejects(
    () =>
      startVerificationSession(
        { matchId: noGeminiDeps.matchId, userId: noGeminiDeps.claimantId },
        noGeminiDeps.deps
      ),
    (err) =>
      err instanceof VerificationError &&
      err.statusCode === 503 &&
      err.code === "AI_NOT_CONFIGURED"
  );

  const noFirestoreDeps = createFixtureDeps();
  noFirestoreDeps.deps.isFirebaseConfigured = () => false;

  await assert.rejects(
    () =>
      getVerificationSessionById(
        { sessionId: "sess-1", userId: "u1" },
        noFirestoreDeps.deps
      ),
    (err) =>
      err instanceof VerificationError &&
      err.statusCode === 503 &&
      err.code === "FIRESTORE_NOT_CONFIGURED"
  );
});

test("rateLimiter enforces per-user window and sets Retry-After", () => {
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, prefix: "t" });
  const req = { user: { id: "u-rl" } };
  let nextCount = 0;

  for (let i = 0; i < 2; i++) {
    const res = {
      statusCode: 200,
      headers: {},
      set(k, v) {
        this.headers[k] = v;
      },
      status(c) {
        this.statusCode = c;
        return this;
      },
      json(b) {
        this.body = b;
        return this;
      },
    };
    limiter(req, res, () => {
      nextCount++;
    });
  }
  assert.equal(nextCount, 2);

  const blockedRes = {
    statusCode: 200,
    headers: {},
    set(k, v) {
      this.headers[k] = v;
    },
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
  limiter(req, blockedRes, () => {
    nextCount++;
  });
  assert.equal(nextCount, 2);
  assert.equal(blockedRes.statusCode, 429);
  assert.ok(Number(blockedRes.headers["Retry-After"]) >= 1);
});

test("sanitizeSessionForViewer never exposes server-only fields", () => {
  const view = sanitizeSessionForViewer({
    sessionId: "s1",
    matchId: "m1",
    category: "docs",
    status: "pending",
    questions: [{ id: "q1", prompt: "What is the authority?", category: "attribute" }],
    expectedAnswers: [{ questionId: "q1", expectedAnswer: "UIDAI" }],
    privateEvidenceSnapshot: { extractedText: ["1234"] },
    evaluationMeta: { combinedScore: 0.9 },
    processedSubmissionIds: ["sub-1"],
    evaluationLockToken: "tok",
    attemptsRemaining: 3,
    maxAttempts: 3,
    expiresAt: "2026-12-08T12:00:00.000Z",
    submissionCount: 0,
    createdAt: "2026-12-08T11:30:00.000Z",
    updatedAt: "2026-12-08T11:30:00.000Z",
  });

  for (const forbidden of [
    "expectedAnswers",
    "privateEvidenceSnapshot",
    "evaluationMeta",
    "processedSubmissionIds",
    "evaluationLockToken",
  ]) {
    assert.equal(forbidden in view, false, `Forbidden key exposed: ${forbidden}`);
  }
});
