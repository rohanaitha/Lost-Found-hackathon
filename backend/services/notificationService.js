import mongoose from "mongoose";
import Profile from "../model/Profile.js";
import { emitToUser } from "./socketService.js";

function toObjectIdIfValid(id) {
  const s = String(id || "");
  return mongoose.Types.ObjectId.isValid(s)
    ? new mongoose.Types.ObjectId(s)
    : undefined;
}

/**
 * Atomically pushes an in-app notification to a user's Profile if `eventId`
 * has not already been recorded, and emits a real-time Socket.IO event.
 */
export async function sendIdempotentUserNotification(
  userId,
  notification,
  deps = {}
) {
  if (!userId || !notification?.eventId || !notification?.type) {
    return { sent: false, reason: "invalid_payload" };
  }

  const ProfileModel = deps.ProfileModel || Profile;
  const emitFn = deps.emitToUser || emitToUser;

  if (!deps.ProfileModel && !mongoose.Types.ObjectId.isValid(String(userId))) {
    return { sent: false, reason: "invalid_user_id" };
  }

  const doc = {
    type: notification.type,
    eventId: String(notification.eventId),
    category: notification.category || undefined,
    postId: toObjectIdIfValid(notification.postId),
    matchId: notification.matchId || undefined,
    recoveryId: notification.recoveryId || undefined,
    newPost: notification.newPost || undefined,
    matchedPosts: Array.isArray(notification.matchedPosts)
      ? notification.matchedPosts
      : [],
    matchedCount: Number(notification.matchedCount || 0),
    meta: notification.meta || undefined,
    message: String(notification.message || ""),
    read: false,
    createdAt: notification.createdAt || new Date(),
  };

  try {
    const updated = await ProfileModel.findOneAndUpdate(
      {
        userId,
        "notifications.eventId": { $ne: doc.eventId },
      },
      {
        $push: { notifications: doc },
      },
      { new: true }
    );

    if (!updated) {
      return { sent: false, deduplicated: true };
    }

    emitFn(userId, "notification", doc);
    return { sent: true, deduplicated: false, notification: doc };
  } catch (err) {
    console.error(
      `Failed to send notification ${doc.eventId} to user ${userId}:`,
      err.message
    );
    return { sent: false, error: err.message };
  }
}

export async function notifyAiMatchAvailable(match, deps = {}) {
  if (!match?.claimantUserId || !match?.matchId) return { sent: false };
  return sendIdempotentUserNotification(
    match.claimantUserId,
    {
      type: "ai_match",
      eventId: `ai_match:${match.matchId}:${match.claimantUserId}`,
      category: match.category,
      postId: match.foundReportId,
      matchId: match.matchId,
      message: `A potential AI match (${Math.round(
        Number(match.score || 0) * 100
      )}% confidence) was found in ${match.category}.`,
      matchedCount: 1,
      meta: {
        matchId: match.matchId,
        score: match.score,
      },
    },
    deps
  );
}

export async function notifyRecoveryStarted(recovery, deps = {}) {
  if (!recovery?.recoveryId) return [];
  const base = {
    type: "recovery_started",
    category: recovery.category,
    postId: recovery.foundReportId,
    matchId: recovery.matchId,
    recoveryId: recovery.recoveryId,
    message:
      "Ownership verification passed. Handover recovery has been initiated — both parties must confirm handover completion.",
  };

  return Promise.all([
    sendIdempotentUserNotification(
      recovery.reportOwnerUserId,
      {
        ...base,
        eventId: `recovery_started:${recovery.recoveryId}:${recovery.reportOwnerUserId}`,
      },
      deps
    ),
    sendIdempotentUserNotification(
      recovery.claimantUserId,
      {
        ...base,
        eventId: `recovery_started:${recovery.recoveryId}:${recovery.claimantUserId}`,
      },
      deps
    ),
  ]);
}

export async function notifyRecoveryConfirmed(recovery, actorRole, deps = {}) {
  if (!recovery?.recoveryId) return { sent: false };
  const recipientUserId =
    actorRole === "owner"
      ? recovery.claimantUserId
      : recovery.reportOwnerUserId;
  const actorLabel = actorRole === "owner" ? "found-item owner" : "claimant";

  return sendIdempotentUserNotification(
    recipientUserId,
    {
      type: "recovery_confirmed",
      eventId: `recovery_confirmed:${recovery.recoveryId}:${actorRole}:${recipientUserId}`,
      category: recovery.category,
      postId: recovery.foundReportId,
      matchId: recovery.matchId,
      recoveryId: recovery.recoveryId,
      message: `The ${actorLabel} has confirmed handover. Please confirm on your side to complete recovery.`,
    },
    deps
  );
}

export async function notifyRecoveryCompleted(recovery, deps = {}) {
  if (!recovery?.recoveryId) return [];
  const base = {
    type: "recovery_completed",
    category: recovery.category,
    postId: recovery.foundReportId,
    matchId: recovery.matchId,
    recoveryId: recovery.recoveryId,
    message:
      "Both parties confirmed handover. Recovery is now marked as completed.",
  };

  return Promise.all([
    sendIdempotentUserNotification(
      recovery.reportOwnerUserId,
      {
        ...base,
        eventId: `recovery_completed:${recovery.recoveryId}:${recovery.reportOwnerUserId}`,
      },
      deps
    ),
    sendIdempotentUserNotification(
      recovery.claimantUserId,
      {
        ...base,
        eventId: `recovery_completed:${recovery.recoveryId}:${recovery.claimantUserId}`,
      },
      deps
    ),
  ]);
}

export async function notifyRecoveryCancelled(recovery, actorRole, deps = {}) {
  if (!recovery?.recoveryId) return [];
  const base = {
    type: "recovery_cancelled",
    category: recovery.category,
    postId: recovery.foundReportId,
    matchId: recovery.matchId,
    recoveryId: recovery.recoveryId,
    message: `Recovery handover was cancelled by the ${
      actorRole === "owner" ? "found-item owner" : "claimant"
    }.`,
  };

  return Promise.all([
    sendIdempotentUserNotification(
      recovery.reportOwnerUserId,
      {
        ...base,
        eventId: `recovery_cancelled:${recovery.recoveryId}:${recovery.reportOwnerUserId}`,
      },
      deps
    ),
    sendIdempotentUserNotification(
      recovery.claimantUserId,
      {
        ...base,
        eventId: `recovery_cancelled:${recovery.recoveryId}:${recovery.claimantUserId}`,
      },
      deps
    ),
  ]);
}
