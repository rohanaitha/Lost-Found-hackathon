import { isFirebaseConfigured } from "../config/firebase.js";
import {
  FIRESTORE_COLLECTIONS,
  requireFirestore,
} from "../config/firestore.js";
import { findReportByCategoryAndId } from "../utils/reportRegistry.js";
import {
  notifyRecoveryCancelled,
  notifyRecoveryCompleted,
  notifyRecoveryConfirmed,
  notifyRecoveryStarted,
} from "../services/notificationService.js";

export const RECOVERY_STATES = Object.freeze({
  PENDING_HANDOVER: "pending_handover",
  OWNER_CONFIRMED: "owner_confirmed",
  CLAIMANT_CONFIRMED: "claimant_confirmed",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
  MANUAL_REVIEW: "manual_review",
});

export class RecoveryError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = "RecoveryError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function getRecoveryDocId(matchId) {
  return `rec_${String(matchId || "").trim()}`;
}

export function getAuthorizedReviewerIds() {
  const raw = process.env.REVIEWER_USER_IDS || "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export function isAuthorizedReviewer(userId) {
  if (!userId) return false;
  const allowlist = getAuthorizedReviewerIds();
  if (allowlist.size === 0) return false;
  return allowlist.has(String(userId).trim());
}

/**
 * Strips internal participant IDs, confirmation replay tokens, and any
 * verification evidence before returning recovery records to clients.
 */
export function sanitizeRecoveryForViewer(record, callerUserId) {
  if (!record || typeof record !== "object") return null;
  const caller = String(callerUserId || "");
  const role =
    caller === String(record.reportOwnerUserId)
      ? "owner"
      : caller === String(record.claimantUserId)
      ? "claimant"
      : "none";

  return {
    recoveryId: record.recoveryId,
    matchId: record.matchId,
    category: record.category,
    lostReportId: record.lostReportId,
    foundReportId: record.foundReportId,
    verificationSessionId: record.verificationSessionId,
    status: record.status,
    role,
    ownerConfirmed: Boolean(record.ownerConfirmation?.confirmed),
    ownerConfirmedAt: record.ownerConfirmation?.confirmedAt || null,
    claimantConfirmed: Boolean(record.claimantConfirmation?.confirmed),
    claimantConfirmedAt: record.claimantConfirmation?.confirmedAt || null,
    canConfirm:
      (role === "owner" &&
        !record.ownerConfirmation?.confirmed &&
        (record.status === RECOVERY_STATES.PENDING_HANDOVER ||
          record.status === RECOVERY_STATES.CLAIMANT_CONFIRMED)) ||
      (role === "claimant" &&
        !record.claimantConfirmation?.confirmed &&
        (record.status === RECOVERY_STATES.PENDING_HANDOVER ||
          record.status === RECOVERY_STATES.OWNER_CONFIRMED)),
    cancellation: record.cancellation
      ? {
          cancelledByRole: record.cancellation.cancelledByRole,
          reason: record.cancellation.reason || null,
          cancelledAt: record.cancellation.cancelledAt,
        }
      : null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt || null,
  };
}

/**
 * POST /ai/recovery/:matchId/start
 * Initiates a mutual-handover recovery timeline for a verified ("passed") match.
 */
export async function startRecoverySession({ matchId, userId }, deps = {}) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const getDb = deps.requireFirestore || requireFirestore;
  const findReport = deps.findReportByCategoryAndId || findReportByCategoryAndId;
  const getNow = deps.nowMs || (() => Date.now());
  const notifyStarted = deps.notifyRecoveryStarted || notifyRecoveryStarted;

  if (!userId) {
    throw new RecoveryError("UNAUTHORIZED", "Unauthorized", 401);
  }
  if (!checkFirebase()) {
    throw new RecoveryError(
      "FIRESTORE_NOT_CONFIGURED",
      "Firestore is not configured",
      503
    );
  }

  const cleanMatchId = String(matchId || "").trim();
  if (!cleanMatchId || cleanMatchId.includes("/") || cleanMatchId.length > 160) {
    throw new RecoveryError("INVALID_MATCH_ID", "Invalid matchId", 400);
  }

  const db = getDb();
  const matchSnap = await db
    .collection(FIRESTORE_COLLECTIONS.AI_MATCHES)
    .doc(cleanMatchId)
    .get();

  if (!matchSnap.exists) {
    throw new RecoveryError("MATCH_NOT_FOUND", "Match record not found", 404);
  }

  const match = matchSnap.data();
  const category = String(match.category || "").trim().toLowerCase();
  const lostReportId = String(match.lostReportId || "");
  const foundReportId = String(match.foundReportId || "");

  if (!category || !lostReportId || !foundReportId) {
    throw new RecoveryError(
      "INVALID_MATCH_RECORD",
      "Match record is missing category or linked report IDs",
      422
    );
  }

  const [{ report: foundReport }, { report: lostReport }] = await Promise.all([
    findReport(category, foundReportId),
    findReport(category, lostReportId),
  ]);

  if (!foundReport || !lostReport) {
    throw new RecoveryError(
      "REPORT_NOT_FOUND",
      "Linked lost or found report no longer exists",
      404
    );
  }

  const reportOwnerUserId = String(foundReport.userId);
  const claimantUserId = String(lostReport.userId);
  const caller = String(userId);

  if (reportOwnerUserId === claimantUserId) {
    throw new RecoveryError(
      "SELF_RECOVERY_FORBIDDEN",
      "A user cannot initiate recovery on their own report",
      403
    );
  }

  if (caller !== reportOwnerUserId && caller !== claimantUserId) {
    throw new RecoveryError(
      "FORBIDDEN",
      "You are not a participant in this match",
      403
    );
  }

  // Strictly require verification status "passed" (never match.score alone)
  const sessionsSnap = await db
    .collection(FIRESTORE_COLLECTIONS.VERIFICATION_SESSIONS)
    .where("matchId", "==", cleanMatchId)
    .where("claimantUserId", "==", claimantUserId)
    .get();

  const sessions = sessionsSnap.docs.map((d) => d.data());
  const passedSession = sessions.find((s) => s.status === "passed");

  if (!passedSession) {
    const manualReviewSession = sessions.find(
      (s) => s.status === "manual_review"
    );
    if (manualReviewSession) {
      throw new RecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "Verification is awaiting manual review and cannot start recovery yet",
        409
      );
    }

    throw new RecoveryError(
      "VERIFICATION_NOT_PASSED",
      "Ownership verification must have status 'passed' before starting recovery",
      409
    );
  }

  const recoveryId = getRecoveryDocId(cleanMatchId);
  const recoveryRef = db
    .collection(FIRESTORE_COLLECTIONS.RECOVERY_TIMELINES)
    .doc(recoveryId);
  const nowIso = new Date(getNow()).toISOString();

  const txResult = await db.runTransaction(async (tx) => {
    const snap = await tx.get(recoveryRef);
    if (snap.exists) {
      const existing = snap.data();
      if (existing.status === RECOVERY_STATES.COMPLETED) {
        throw new RecoveryError(
          "RECOVERY_ALREADY_COMPLETED",
          "This recovery has already been completed and cannot be reopened",
          409
        );
      }
      if (existing.status === RECOVERY_STATES.CANCELLED) {
        throw new RecoveryError(
          "RECOVERY_CANCELLED",
          "This recovery was cancelled and cannot be reopened",
          409
        );
      }
      if (existing.status === RECOVERY_STATES.MANUAL_REVIEW) {
        throw new RecoveryError(
          "MANUAL_REVIEW_REQUIRED",
          "Recovery is in manual review",
          409
        );
      }
      return { created: false, record: existing };
    }

    const newRecord = {
      recoveryId,
      matchId: cleanMatchId,
      category,
      lostReportId,
      foundReportId,
      claimantUserId,
      reportOwnerUserId,
      verificationSessionId: passedSession.sessionId,
      status: RECOVERY_STATES.PENDING_HANDOVER,
      ownerConfirmation: {
        confirmed: false,
        confirmedAt: null,
        note: null,
        confirmationId: null,
      },
      claimantConfirmation: {
        confirmed: false,
        confirmedAt: null,
        note: null,
        confirmationId: null,
      },
      cancellation: null,
      processedConfirmationIds: [],
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
    };

    tx.set(recoveryRef, newRecord);
    return { created: true, record: newRecord };
  });

  if (txResult.created) {
    await notifyStarted(txResult.record, deps).catch(() => {});
  }

  return {
    created: txResult.created,
    recovery: sanitizeRecoveryForViewer(txResult.record, caller),
  };
}

/**
 * POST /ai/recovery/:recoveryId/confirm
 * Atomically records owner handover confirmation, claimant receipt confirmation,
 * or cancellation inside a Firestore transaction.
 */
export async function confirmOrCancelRecovery(
  {
    recoveryId,
    userId,
    action = "confirm",
    note = null,
    reason = null,
    confirmationId = null,
  },
  deps = {}
) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const getDb = deps.requireFirestore || requireFirestore;
  const getNow = deps.nowMs || (() => Date.now());
  const notifyConfirmed =
    deps.notifyRecoveryConfirmed || notifyRecoveryConfirmed;
  const notifyCompleted =
    deps.notifyRecoveryCompleted || notifyRecoveryCompleted;
  const notifyCancelled =
    deps.notifyRecoveryCancelled || notifyRecoveryCancelled;

  if (!userId) {
    throw new RecoveryError("UNAUTHORIZED", "Unauthorized", 401);
  }
  if (!checkFirebase()) {
    throw new RecoveryError(
      "FIRESTORE_NOT_CONFIGURED",
      "Firestore is not configured",
      503
    );
  }

  const cleanRecoveryId = String(recoveryId || "").trim();
  if (!cleanRecoveryId || cleanRecoveryId.includes("/") || cleanRecoveryId.length > 180) {
    throw new RecoveryError("INVALID_RECOVERY_ID", "Invalid recoveryId", 400);
  }

  const normalizedAction = String(action || "confirm").trim().toLowerCase();
  if (normalizedAction !== "confirm" && normalizedAction !== "cancel") {
    throw new RecoveryError(
      "INVALID_ACTION",
      "Action must be 'confirm' or 'cancel'",
      400
    );
  }

  const cleanNote =
    typeof note === "string" && note.trim() ? note.trim().slice(0, 300) : null;
  const cleanReason =
    typeof reason === "string" && reason.trim()
      ? reason.trim().slice(0, 300)
      : null;
  const cleanConfirmationId =
    typeof confirmationId === "string" && confirmationId.trim()
      ? confirmationId.trim().slice(0, 120)
      : null;

  const db = getDb();
  const recoveryRef = db
    .collection(FIRESTORE_COLLECTIONS.RECOVERY_TIMELINES)
    .doc(cleanRecoveryId);
  const caller = String(userId);
  const nowIso = new Date(getNow()).toISOString();

  const txResult = await db.runTransaction(async (tx) => {
    const snap = await tx.get(recoveryRef);
    if (!snap.exists) {
      throw new RecoveryError(
        "RECOVERY_NOT_FOUND",
        "Recovery record not found",
        404
      );
    }

    const rec = snap.data();

    if (String(rec.claimantUserId) === String(rec.reportOwnerUserId)) {
      throw new RecoveryError(
        "SELF_RECOVERY_FORBIDDEN",
        "Self-recovery is not allowed",
        403
      );
    }

    const isOwner = caller === String(rec.reportOwnerUserId);
    const isClaimant = caller === String(rec.claimantUserId);
    if (!isOwner && !isClaimant) {
      throw new RecoveryError(
        "FORBIDDEN",
        "You are not authorized to update this recovery",
        403
      );
    }
    const actorRole = isOwner ? "owner" : "claimant";

    if (rec.status === RECOVERY_STATES.COMPLETED) {
      throw new RecoveryError(
        "RECOVERY_ALREADY_COMPLETED",
        "Completed recovery cannot be modified or reopened",
        409
      );
    }
    if (rec.status === RECOVERY_STATES.CANCELLED) {
      throw new RecoveryError(
        "RECOVERY_CANCELLED",
        "Cancelled recovery cannot be modified or reopened",
        409
      );
    }
    if (rec.status === RECOVERY_STATES.MANUAL_REVIEW) {
      throw new RecoveryError(
        "MANUAL_REVIEW_REQUIRED",
        "Cannot confirm recovery while in manual review",
        409
      );
    }

    const processedIds = Array.isArray(rec.processedConfirmationIds)
      ? rec.processedConfirmationIds
      : [];
    if (cleanConfirmationId && processedIds.includes(cleanConfirmationId)) {
      throw new RecoveryError(
        "REPLAY_DETECTED",
        "Duplicate confirmationId detected",
        409
      );
    }

    const nextProcessedIds = cleanConfirmationId
      ? [...processedIds, cleanConfirmationId]
      : processedIds;

    if (normalizedAction === "cancel") {
      const updated = {
        ...rec,
        status: RECOVERY_STATES.CANCELLED,
        cancellation: {
          cancelledByRole: actorRole,
          reason: cleanReason,
          cancelledAt: nowIso,
        },
        processedConfirmationIds: nextProcessedIds,
        updatedAt: nowIso,
      };
      tx.set(recoveryRef, updated, { merge: true });
      return { actorRole, event: "cancelled", record: updated };
    }

    if (actorRole === "owner" && rec.ownerConfirmation?.confirmed) {
      throw new RecoveryError(
        "DUPLICATE_CONFIRMATION",
        "Found-item owner has already confirmed handover",
        409
      );
    }
    if (actorRole === "claimant" && rec.claimantConfirmation?.confirmed) {
      throw new RecoveryError(
        "DUPLICATE_CONFIRMATION",
        "Claimant has already confirmed receipt",
        409
      );
    }

    const nextOwnerConf =
      actorRole === "owner"
        ? {
            confirmed: true,
            confirmedAt: nowIso,
            note: cleanNote,
            confirmationId: cleanConfirmationId,
          }
        : rec.ownerConfirmation;

    const nextClaimantConf =
      actorRole === "claimant"
        ? {
            confirmed: true,
            confirmedAt: nowIso,
            note: cleanNote,
            confirmationId: cleanConfirmationId,
          }
        : rec.claimantConfirmation;

    const bothConfirmed =
      Boolean(nextOwnerConf?.confirmed) && Boolean(nextClaimantConf?.confirmed);

    const nextStatus = bothConfirmed
      ? RECOVERY_STATES.COMPLETED
      : actorRole === "owner"
      ? RECOVERY_STATES.OWNER_CONFIRMED
      : RECOVERY_STATES.CLAIMANT_CONFIRMED;

    const updated = {
      ...rec,
      status: nextStatus,
      ownerConfirmation: nextOwnerConf,
      claimantConfirmation: nextClaimantConf,
      processedConfirmationIds: nextProcessedIds,
      updatedAt: nowIso,
      completedAt: bothConfirmed ? nowIso : null,
    };

    tx.set(recoveryRef, updated, { merge: true });
    return {
      actorRole,
      event: bothConfirmed ? "completed" : "confirmed_partial",
      record: updated,
    };
  });

  if (txResult.event === "completed") {
    try {
      await db
        .collection(FIRESTORE_COLLECTIONS.AI_MATCHES)
        .doc(txResult.record.matchId)
        .set(
          {
            status: "completed",
            updatedAt: nowIso,
          },
          { merge: true }
        );
    } catch {
      // Do not fail completed recovery if match status sync fails
    }
    await notifyCompleted(txResult.record, deps).catch(() => {});
  } else if (txResult.event === "cancelled") {
    await notifyCancelled(txResult.record, txResult.actorRole, deps).catch(
      () => {}
    );
  } else {
    await notifyConfirmed(txResult.record, txResult.actorRole, deps).catch(
      () => {}
    );
  }

  return sanitizeRecoveryForViewer(txResult.record, caller);
}

/**
 * POST /ai/verification/:sessionId/manual-review
 * Allows ONLY an explicitly configured reviewer (REVIEWER_USER_IDS) who is
 * not a party to the claim to approve or reject a manual_review session.
 */
export async function resolveManualReviewSession(
  { sessionId, reviewerUserId, decision, reason = "" },
  deps = {}
) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const getDb = deps.requireFirestore || requireFirestore;
  const checkReviewer = deps.isAuthorizedReviewer || isAuthorizedReviewer;
  const getNow = deps.nowMs || (() => Date.now());

  if (!reviewerUserId) {
    throw new RecoveryError("UNAUTHORIZED", "Unauthorized", 401);
  }
  if (!checkReviewer(reviewerUserId)) {
    throw new RecoveryError(
      "REVIEWER_FORBIDDEN",
      "Only an explicitly authorized reviewer may resolve manual-review cases",
      403
    );
  }
  if (!checkFirebase()) {
    throw new RecoveryError(
      "FIRESTORE_NOT_CONFIGURED",
      "Firestore is not configured",
      503
    );
  }

  const cleanSessionId = String(sessionId || "").trim();
  if (!cleanSessionId || cleanSessionId.includes("/") || cleanSessionId.length > 128) {
    throw new RecoveryError("INVALID_SESSION_ID", "Invalid sessionId", 400);
  }

  const normalizedDecision = String(decision || "").trim().toLowerCase();
  if (normalizedDecision !== "approved" && normalizedDecision !== "rejected") {
    throw new RecoveryError(
      "INVALID_REVIEW_DECISION",
      "Decision must be 'approved' or 'rejected'",
      400
    );
  }

  const cleanReason = String(reason || "").trim().slice(0, 300);
  if (!cleanReason) {
    throw new RecoveryError(
      "REVIEW_REASON_REQUIRED",
      "A review reason is required",
      400
    );
  }

  const db = getDb();
  const sessionRef = db
    .collection(FIRESTORE_COLLECTIONS.VERIFICATION_SESSIONS)
    .doc(cleanSessionId);
  const nowIso = new Date(getNow()).toISOString();
  const reviewer = String(reviewerUserId);

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(sessionRef);
    if (!snap.exists) {
      throw new RecoveryError(
        "SESSION_NOT_FOUND",
        "Verification session not found",
        404
      );
    }

    const session = snap.data();

    if (
      reviewer === String(session.claimantUserId) ||
      reviewer === String(session.reportOwnerUserId)
    ) {
      throw new RecoveryError(
        "REVIEWER_CONFLICT_OF_INTEREST",
        "A participant in the match cannot resolve its manual review",
        403
      );
    }

    if (session.status !== "manual_review") {
      throw new RecoveryError(
        "NOT_IN_MANUAL_REVIEW",
        `Verification session is '${session.status}', not 'manual_review'`,
        409
      );
    }

    const nextStatus =
      normalizedDecision === "approved" ? "passed" : "failed";

    tx.set(
      sessionRef,
      {
        status: nextStatus,
        manualReview: {
          decision: normalizedDecision,
          reviewerUserId: reviewer,
          reason: cleanReason,
          decidedAt: nowIso,
        },
        updatedAt: nowIso,
      },
      { merge: true }
    );

    return {
      sessionId: cleanSessionId,
      matchId: session.matchId,
      status: nextStatus,
      decision: normalizedDecision,
      decidedAt: nowIso,
    };
  });

  return result;
}

/**
 * GET /ai/recovery/:recoveryId
 */
export async function getRecoveryById({ recoveryId, userId }, deps = {}) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const getDb = deps.requireFirestore || requireFirestore;

  if (!userId) {
    throw new RecoveryError("UNAUTHORIZED", "Unauthorized", 401);
  }
  if (!checkFirebase()) {
    throw new RecoveryError(
      "FIRESTORE_NOT_CONFIGURED",
      "Firestore is not configured",
      503
    );
  }

  const cleanId = String(recoveryId || "").trim();
  if (!cleanId || cleanId.includes("/") || cleanId.length > 180) {
    throw new RecoveryError("INVALID_RECOVERY_ID", "Invalid recoveryId", 400);
  }

  const snap = await getDb()
    .collection(FIRESTORE_COLLECTIONS.RECOVERY_TIMELINES)
    .doc(cleanId)
    .get();

  if (!snap.exists) {
    throw new RecoveryError(
      "RECOVERY_NOT_FOUND",
      "Recovery record not found",
      404
    );
  }

  const rec = snap.data();
  const caller = String(userId);
  if (
    caller !== String(rec.claimantUserId) &&
    caller !== String(rec.reportOwnerUserId)
  ) {
    throw new RecoveryError(
      "FORBIDDEN",
      "You are not authorized to view this recovery",
      403
    );
  }

  return sanitizeRecoveryForViewer(rec, caller);
}

/**
 * GET /ai/recovery
 */
export async function listRecoveriesForUser(
  { userId, status = null },
  deps = {}
) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const getDb = deps.requireFirestore || requireFirestore;

  if (!userId) {
    throw new RecoveryError("UNAUTHORIZED", "Unauthorized", 401);
  }
  if (!checkFirebase()) {
    throw new RecoveryError(
      "FIRESTORE_NOT_CONFIGURED",
      "Firestore is not configured",
      503
    );
  }

  const db = getDb();
  const col = db.collection(FIRESTORE_COLLECTIONS.RECOVERY_TIMELINES);
  const caller = String(userId);

  const [asClaimant, asOwner] = await Promise.all([
    col.where("claimantUserId", "==", caller).get(),
    col.where("reportOwnerUserId", "==", caller).get(),
  ]);

  const byId = new Map();
  for (const snap of [asClaimant, asOwner]) {
    for (const doc of snap.docs) {
      byId.set(doc.id, { recoveryId: doc.id, ...doc.data() });
    }
  }

  let items = Array.from(byId.values());
  if (status) {
    const st = String(status).trim().toLowerCase();
    items = items.filter((r) => String(r.status).toLowerCase() === st);
  }

  items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return items.map((r) => sanitizeRecoveryForViewer(r, caller));
}
