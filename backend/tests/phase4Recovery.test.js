import test from "node:test";
import assert from "node:assert/strict";
import {
  RECOVERY_STATES,
  RecoveryError,
  confirmOrCancelRecovery,
  getRecoveryById,
  listRecoveriesForUser,
  resolveManualReviewSession,
  sanitizeRecoveryForViewer,
  startRecoverySession,
} from "../agents/recoveryAgent.js";
import {
  notifyAiMatchAvailable,
  sendIdempotentUserNotification,
} from "../services/notificationService.js";
import { FIRESTORE_COLLECTIONS } from "../config/firestore.js";

function createInMemoryFirestore(seed = {}) {
  const store = new Map();
  for (const [colName, docs] of Object.entries(seed)) {
    const map = new Map();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, structuredClone(data));
    }
    store.set(colName, map);
  }

  function getColMap(name) {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  }

  function makeDocRef(colName, docId) {
    return {
      id: docId,
      async get() {
        const val = getColMap(colName).get(docId);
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

  // Serialized async transaction queue to model Firestore single-doc atomicity
  let txChain = Promise.resolve();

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
                const ok = filters.every(
                  (f) => f.op === "==" && data[f.field] === f.value
                );
                if (ok) {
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
    runTransaction(fn) {
      const run = txChain.then(async () => {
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
      });
      txChain = run.catch(() => {});
      return run;
    },
  };

  return { db, getColMap };
}

function createMockProfileModel(initialProfiles = {}) {
  const profiles = new Map();
  for (const [userId, data] of Object.entries(initialProfiles)) {
    profiles.set(String(userId), {
      userId: String(userId),
      coins: 10,
      notifications: [],
      ...structuredClone(data),
    });
  }

  return {
    profiles,
    async findOneAndUpdate(filter, update) {
      const p = profiles.get(String(filter.userId));
      if (!p) return null;
      const excludedEventId = filter["notifications.eventId"]?.$ne;
      if (
        excludedEventId &&
        p.notifications.some((n) => n.eventId === excludedEventId)
      ) {
        return null;
      }
      if (update.$push?.notifications) {
        p.notifications.push(structuredClone(update.$push.notifications));
      }
      return structuredClone(p);
    },
  };
}

function createRecoveryFixture({
  verificationStatus = "passed",
  ownerId = "owner-1",
  claimantId = "claimant-1",
  matchScore = 0.92,
} = {}) {
  const matchId = "electronics_lost-1_found-1";
  const sessionId = "sess-1";
  const foundId = "65f000000000000000000101";
  const lostId = "65f000000000000000000102";

  const seed = {
    [FIRESTORE_COLLECTIONS.AI_MATCHES]: {
      [matchId]: {
        matchId,
        category: "electronics",
        lostReportId: lostId,
        foundReportId: foundId,
        claimantUserId: claimantId,
        reportOwnerUserId: ownerId,
        score: matchScore,
        status: "pending",
      },
    },
    ...(verificationStatus
      ? {
          [FIRESTORE_COLLECTIONS.VERIFICATION_SESSIONS]: {
            [sessionId]: {
              sessionId,
              matchId,
              category: "electronics",
              lostReportId: lostId,
              foundReportId: foundId,
              claimantUserId: claimantId,
              reportOwnerUserId: ownerId,
              expectedAnswers: [
                { questionId: "q1", expectedAnswer: "SECRET-CODE" },
              ],
              status: verificationStatus,
            },
          },
        }
      : {}),
  };

  const { db, getColMap } = createInMemoryFirestore(seed);
  const ProfileModel = createMockProfileModel({
    [ownerId]: { coins: 20 },
    [claimantId]: { coins: 30 },
  });
  const socketEvents = [];
  let clock = 1_700_000_000_000;

  const reports = {
    [foundId]: { _id: foundId, userId: ownerId, reportType: "found" },
    [lostId]: { _id: lostId, userId: claimantId, reportType: "lost" },
  };

  const deps = {
    isFirebaseConfigured: () => true,
    requireFirestore: () => db,
    findReportByCategoryAndId: async (_cat, id) => ({
      category: "electronics",
      report: reports[id] || null,
    }),
    ProfileModel,
    emitToUser: (userId, event, payload) => {
      socketEvents.push({ userId, event, payload });
      return true;
    },
    nowMs: () => {
      clock += 1000;
      return clock;
    },
  };

  return {
    deps,
    db,
    getColMap,
    ProfileModel,
    socketEvents,
    matchId,
    sessionId,
    ownerId,
    claimantId,
    foundId,
    lostId,
  };
}

// ---------------------------------------------------------------------------
// TESTS
// ---------------------------------------------------------------------------

test("successful mutual confirmation completes recovery, syncs match, sends deduplicated notifications, and leaves wallets untouched", async () => {
  const fx = createRecoveryFixture({ verificationStatus: "passed" });

  // 1. Start recovery
  const started = await startRecoverySession(
    { matchId: fx.matchId, userId: fx.claimantId },
    fx.deps
  );
  assert.equal(started.created, true);
  assert.equal(started.recovery.status, RECOVERY_STATES.PENDING_HANDOVER);
  assert.equal(started.recovery.completedAt, null);

  // Both parties notified on start
  assert.equal(fx.ProfileModel.profiles.get(fx.ownerId).notifications.length, 1);
  assert.equal(fx.ProfileModel.profiles.get(fx.claimantId).notifications.length, 1);

  // 2. Owner confirms handover -> one-sided state owner_confirmed
  const afterOwner = await confirmOrCancelRecovery(
    {
      recoveryId: started.recovery.recoveryId,
      userId: fx.ownerId,
      confirmationId: "conf-owner-1",
      note: "Handed over at library",
    },
    fx.deps
  );
  assert.equal(afterOwner.status, RECOVERY_STATES.OWNER_CONFIRMED);
  assert.equal(afterOwner.ownerConfirmed, true);
  assert.equal(afterOwner.claimantConfirmed, false);
  assert.equal(afterOwner.completedAt, null);

  // Claimant notified about owner confirmation
  assert.equal(fx.ProfileModel.profiles.get(fx.claimantId).notifications.length, 2);

  // 3. Claimant confirms receipt -> completed!
  const afterClaimant = await confirmOrCancelRecovery(
    {
      recoveryId: started.recovery.recoveryId,
      userId: fx.claimantId,
      confirmationId: "conf-claimant-1",
    },
    fx.deps
  );
  assert.equal(afterClaimant.status, RECOVERY_STATES.COMPLETED);
  assert.equal(afterClaimant.ownerConfirmed, true);
  assert.equal(afterClaimant.claimantConfirmed, true);
  assert.ok(afterClaimant.completedAt);

  // Match status updated to completed
  assert.equal(
    fx.getColMap(FIRESTORE_COLLECTIONS.AI_MATCHES).get(fx.matchId).status,
    "completed"
  );

  // Both parties received completion notification
  assert.equal(
    fx.ProfileModel.profiles
      .get(fx.ownerId)
      .notifications.some((n) => n.type === "recovery_completed"),
    true
  );
  assert.equal(
    fx.ProfileModel.profiles
      .get(fx.claimantId)
      .notifications.some((n) => n.type === "recovery_completed"),
    true
  );
  assert.ok(fx.socketEvents.some((e) => e.event === "notification"));

  // Wallets untouched
  assert.equal(fx.ProfileModel.profiles.get(fx.ownerId).coins, 20);
  assert.equal(fx.ProfileModel.profiles.get(fx.claimantId).coins, 30);

  // Completed recovery cannot be reopened via start or confirm
  await assert.rejects(
    () =>
      startRecoverySession(
        { matchId: fx.matchId, userId: fx.claimantId },
        fx.deps
      ),
    (err) => err instanceof RecoveryError && err.code === "RECOVERY_ALREADY_COMPLETED"
  );
  await assert.rejects(
    () =>
      confirmOrCancelRecovery(
        { recoveryId: started.recovery.recoveryId, userId: fx.ownerId },
        fx.deps
      ),
    (err) => err instanceof RecoveryError && err.code === "RECOVERY_ALREADY_COMPLETED"
  );
});

test("one-sided claimant confirmation stays claimant_confirmed until owner confirms", async () => {
  const fx = createRecoveryFixture({ verificationStatus: "passed" });
  const { recovery } = await startRecoverySession(
    { matchId: fx.matchId, userId: fx.ownerId },
    fx.deps
  );

  const afterClaimant = await confirmOrCancelRecovery(
    { recoveryId: recovery.recoveryId, userId: fx.claimantId },
    fx.deps
  );
  assert.equal(afterClaimant.status, RECOVERY_STATES.CLAIMANT_CONFIRMED);
  assert.equal(afterClaimant.claimantConfirmed, true);
  assert.equal(afterClaimant.ownerConfirmed, false);
  assert.equal(afterClaimant.completedAt, null);
});

test("rejects recovery when verification failed, pending, missing, or only high match score", async () => {
  for (const status of ["failed", "pending", "expired", null]) {
    const fx = createRecoveryFixture({
      verificationStatus: status,
      matchScore: 0.99, // High score alone must NEVER enable recovery
    });
    await assert.rejects(
      () =>
        startRecoverySession(
          { matchId: fx.matchId, userId: fx.claimantId },
          fx.deps
        ),
      (err) =>
        err instanceof RecoveryError &&
        err.statusCode === 409 &&
        err.code === "VERIFICATION_NOT_PASSED"
    );
  }
});

test("manual_review blocks recovery until an authorized reviewer approves; participants and unauthorized users cannot resolve it", async () => {
  const fx = createRecoveryFixture({ verificationStatus: "manual_review" });

  await assert.rejects(
    () =>
      startRecoverySession(
        { matchId: fx.matchId, userId: fx.claimantId },
        fx.deps
      ),
    (err) =>
      err instanceof RecoveryError &&
      err.statusCode === 409 &&
      err.code === "MANUAL_REVIEW_REQUIRED"
  );

  // Unauthorized user cannot resolve manual review
  await assert.rejects(
    () =>
      resolveManualReviewSession(
        {
          sessionId: fx.sessionId,
          reviewerUserId: "random-user",
          decision: "approved",
          reason: "Looks good",
        },
        { ...fx.deps, isAuthorizedReviewer: () => false }
      ),
    (err) => err instanceof RecoveryError && err.code === "REVIEWER_FORBIDDEN"
  );

  // Participant cannot approve their own case even if in allowlist
  await assert.rejects(
    () =>
      resolveManualReviewSession(
        {
          sessionId: fx.sessionId,
          reviewerUserId: fx.claimantId,
          decision: "approved",
          reason: "Self approve",
        },
        { ...fx.deps, isAuthorizedReviewer: () => true }
      ),
    (err) =>
      err instanceof RecoveryError &&
      err.code === "REVIEWER_CONFLICT_OF_INTEREST"
  );

  // Authorized independent reviewer approves -> session becomes passed and omits secrets
  const reviewRes = await resolveManualReviewSession(
    {
      sessionId: fx.sessionId,
      reviewerUserId: "admin-reviewer-1",
      decision: "approved",
      reason: "Verified photo receipt offline",
    },
    {
      ...fx.deps,
      isAuthorizedReviewer: (id) => id === "admin-reviewer-1",
    }
  );
  assert.equal(reviewRes.status, "passed");
  assert.equal("expectedAnswers" in reviewRes, false);

  // Recovery can now proceed!
  const started = await startRecoverySession(
    { matchId: fx.matchId, userId: fx.claimantId },
    fx.deps
  );
  assert.equal(started.created, true);
  assert.equal(started.recovery.status, RECOVERY_STATES.PENDING_HANDOVER);
});

test("unauthorized users and self-recovery attempts are blocked", async () => {
  const fx = createRecoveryFixture({ verificationStatus: "passed" });

  await assert.rejects(
    () =>
      startRecoverySession(
        { matchId: fx.matchId, userId: "intruder-1" },
        fx.deps
      ),
    (err) => err instanceof RecoveryError && err.statusCode === 403
  );

  const { recovery } = await startRecoverySession(
    { matchId: fx.matchId, userId: fx.claimantId },
    fx.deps
  );

  await assert.rejects(
    () =>
      confirmOrCancelRecovery(
        { recoveryId: recovery.recoveryId, userId: "intruder-1" },
        fx.deps
      ),
    (err) => err instanceof RecoveryError && err.statusCode === 403
  );

  await assert.rejects(
    () =>
      getRecoveryById(
        { recoveryId: recovery.recoveryId, userId: "intruder-1" },
        fx.deps
      ),
    (err) => err instanceof RecoveryError && err.statusCode === 403
  );

  // Self-recovery blocked even if reports share userId
  const selfFx = createRecoveryFixture({
    verificationStatus: "passed",
    ownerId: "same-u",
    claimantId: "same-u",
  });
  await assert.rejects(
    () =>
      startRecoverySession(
        { matchId: selfFx.matchId, userId: "same-u" },
        selfFx.deps
      ),
    (err) =>
      err instanceof RecoveryError && err.code === "SELF_RECOVERY_FORBIDDEN"
  );
});

test("duplicate start requests, duplicate confirmations, replay IDs, and concurrent confirmations are handled safely", async () => {
  const fx = createRecoveryFixture({ verificationStatus: "passed" });

  // Duplicate start returns existing recovery idempotently
  const s1 = await startRecoverySession(
    { matchId: fx.matchId, userId: fx.claimantId },
    fx.deps
  );
  const s2 = await startRecoverySession(
    { matchId: fx.matchId, userId: fx.ownerId },
    fx.deps
  );
  assert.equal(s1.created, true);
  assert.equal(s2.created, false);
  assert.equal(s2.recovery.recoveryId, s1.recovery.recoveryId);

  // Concurrent confirmations from the same user -> exactly 1 succeeds, 1 rejected
  const sameUserResults = await Promise.allSettled([
    confirmOrCancelRecovery(
      {
        recoveryId: s1.recovery.recoveryId,
        userId: fx.ownerId,
        confirmationId: "dup-race-1",
      },
      fx.deps
    ),
    confirmOrCancelRecovery(
      {
        recoveryId: s1.recovery.recoveryId,
        userId: fx.ownerId,
        confirmationId: "dup-race-2",
      },
      fx.deps
    ),
  ]);
  const fulfilled = sameUserResults.filter((r) => r.status === "fulfilled");
  const rejected = sameUserResults.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, "DUPLICATE_CONFIRMATION");

  // Replay of same confirmationId from claimant blocked
  await assert.rejects(
    () =>
      confirmOrCancelRecovery(
        {
          recoveryId: s1.recovery.recoveryId,
          userId: fx.claimantId,
          confirmationId: "dup-race-1",
        },
        fx.deps
      ),
    (err) => err instanceof RecoveryError && err.code === "REPLAY_DETECTED"
  );
});

test("cancellation transitions to cancelled, notifies both parties, and blocks later confirmation", async () => {
  const fx = createRecoveryFixture({ verificationStatus: "passed" });
  const { recovery } = await startRecoverySession(
    { matchId: fx.matchId, userId: fx.claimantId },
    fx.deps
  );

  const cancelled = await confirmOrCancelRecovery(
    {
      recoveryId: recovery.recoveryId,
      userId: fx.ownerId,
      action: "cancel",
      reason: "Claimant did not show up",
    },
    fx.deps
  );
  assert.equal(cancelled.status, RECOVERY_STATES.CANCELLED);
  assert.equal(cancelled.cancellation.cancelledByRole, "owner");

  // Both parties notified
  assert.equal(
    fx.ProfileModel.profiles
      .get(fx.ownerId)
      .notifications.some((n) => n.type === "recovery_cancelled"),
    true
  );
  assert.equal(
    fx.ProfileModel.profiles
      .get(fx.claimantId)
      .notifications.some((n) => n.type === "recovery_cancelled"),
    true
  );

  // Subsequent confirmation blocked
  await assert.rejects(
    () =>
      confirmOrCancelRecovery(
        { recoveryId: recovery.recoveryId, userId: fx.claimantId },
        fx.deps
      ),
    (err) => err instanceof RecoveryError && err.code === "RECOVERY_CANCELLED"
  );
});

test("notification deduplication prevents duplicate in-app and Socket.IO events", async () => {
  const ProfileModel = createMockProfileModel({ "u-1": { coins: 10 } });
  const emitted = [];
  const deps = {
    ProfileModel,
    emitToUser: (u, ev, p) => {
      emitted.push({ u, ev, p });
      return true;
    },
  };

  const n1 = await sendIdempotentUserNotification(
    "u-1",
    {
      type: "recovery_started",
      eventId: "evt-unique-1",
      message: "Started",
    },
    deps
  );
  const n2 = await sendIdempotentUserNotification(
    "u-1",
    {
      type: "recovery_started",
      eventId: "evt-unique-1",
      message: "Started",
    },
    deps
  );

  assert.equal(n1.sent, true);
  assert.equal(n2.sent, false);
  assert.equal(n2.deduplicated, true);
  assert.equal(ProfileModel.profiles.get("u-1").notifications.length, 1);
  assert.equal(emitted.length, 1);

  const m1 = await notifyAiMatchAvailable(
    {
      matchId: "m-1",
      claimantUserId: "u-1",
      foundReportId: "65f000000000000000000101",
      category: "electronics",
      score: 0.85,
    },
    deps
  );
  const m2 = await notifyAiMatchAvailable(
    {
      matchId: "m-1",
      claimantUserId: "u-1",
      foundReportId: "65f000000000000000000101",
      category: "electronics",
      score: 0.85,
    },
    deps
  );
  assert.equal(m1.sent, true);
  assert.equal(m2.deduplicated, true);
});

test("recovery history returns participant-scoped sanitized records", async () => {
  const fx = createRecoveryFixture({ verificationStatus: "passed" });
  await startRecoverySession(
    { matchId: fx.matchId, userId: fx.claimantId },
    fx.deps
  );

  const claimantHistory = await listRecoveriesForUser(
    { userId: fx.claimantId },
    fx.deps
  );
  assert.equal(claimantHistory.length, 1);
  assert.equal(claimantHistory[0].role, "claimant");
  assert.equal("claimantUserId" in claimantHistory[0], false);
  assert.equal("reportOwnerUserId" in claimantHistory[0], false);
  assert.equal("processedConfirmationIds" in claimantHistory[0], false);

  const intruderHistory = await listRecoveriesForUser(
    { userId: "intruder-1" },
    fx.deps
  );
  assert.equal(intruderHistory.length, 0);

  const sanitized = sanitizeRecoveryForViewer(
    {
      recoveryId: "rec_1",
      matchId: "m_1",
      category: "docs",
      lostReportId: "l1",
      foundReportId: "f1",
      verificationSessionId: "s1",
      claimantUserId: "u1",
      reportOwnerUserId: "u2",
      status: "pending_handover",
      ownerConfirmation: { confirmed: false },
      claimantConfirmation: { confirmed: false },
      processedConfirmationIds: ["cid-1"],
      createdAt: "2026-12-08T00:00:00.000Z",
      updatedAt: "2026-12-08T00:00:00.000Z",
    },
    "u1"
  );
  assert.equal("claimantUserId" in sanitized, false);
  assert.equal("processedConfirmationIds" in sanitized, false);
});
