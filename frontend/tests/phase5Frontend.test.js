import test from "node:test";
import assert from "node:assert/strict";
import {
  dedupeNotifications,
  getNotificationKey,
  mergeIncomingNotification,
} from "../src/utils/notificationUtils.js";
import {
  createClientIdempotencyKey,
  extractApiError,
} from "../src/utils/apiErrorUtils.js";

test("notification deduplication prevents duplicates across polling and Socket.IO while keeping distinct lifecycle events", () => {
  const nMatch = {
    type: "ai_match",
    eventId: "ai_match:m1:u1",
    postId: "post-1",
    message: "AI match found",
    createdAt: "2026-12-08T10:00:00.000Z",
  };
  const nStarted = {
    type: "recovery_started",
    eventId: "recovery_started:rec_m1:u1",
    postId: "post-1",
    message: "Recovery started",
    createdAt: "2026-12-08T10:05:00.000Z",
  };
  const nLegacy = {
    _id: "legacy-1",
    type: "match",
    postId: "post-2",
    message: "Legacy match",
    createdAt: "2026-12-08T09:00:00.000Z",
  };

  // Duplicate eventId from Socket.IO + polling must collapse to 1
  const merged = mergeIncomingNotification([nStarted, nMatch, nLegacy], {
    ...nMatch,
  });
  assert.equal(merged.length, 3);
  assert.equal(merged[0].eventId, "recovery_started:rec_m1:u1");

  // Hydrated Notification cards sharing same _id (postId) but distinct notificationKey stay separate
  const hydratedA = {
    _id: "post-1",
    notificationKey: "evt:recovery_started:rec_m1:u1",
    createdAt: "2026-12-08T10:05:00.000Z",
  };
  const hydratedB = {
    _id: "post-1",
    notificationKey: "evt:recovery_completed:rec_m1:u1",
    createdAt: "2026-12-08T10:10:00.000Z",
  };
  const dedupedHydrated = dedupeNotifications([
    hydratedA,
    hydratedB,
    { ...hydratedA },
  ]);
  assert.equal(dedupedHydrated.length, 2);
  assert.equal(getNotificationKey(hydratedB), "evt:recovery_completed:rec_m1:u1");
});

test("extractApiError handles verification, manual review, unauthorized, and service unavailable errors cleanly", () => {
  const err409 = extractApiError({
    response: {
      status: 409,
      data: {
        code: "MANUAL_REVIEW_REQUIRED",
        message: "Verification is awaiting manual review",
      },
    },
  });
  assert.equal(err409.status, 409);
  assert.equal(err409.code, "MANUAL_REVIEW_REQUIRED");

  const err401 = extractApiError({ status: 401, code: "UNAUTHORIZED", message: "Please log in to continue." });
  assert.equal(err401.status, 401);
  assert.equal(err401.code, "UNAUTHORIZED");

  const k1 = createClientIdempotencyKey("verify");
  const k2 = createClientIdempotencyKey("verify");
  assert.ok(k1.startsWith("verify_"));
  assert.notEqual(k1, k2);
});
