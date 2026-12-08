/**
 * Produces a deterministic deduplication key for both legacy MongoDB match
 * notifications and Phase 4 AI / recovery notifications.
 */
export function getNotificationKey(notification) {
  if (!notification || typeof notification !== "object") return "";
  if (notification.notificationKey) return notification.notificationKey;
  if (notification.eventId) return `evt:${notification.eventId}`;
  if (notification._id) return `id:${notification._id}`;
  return `fallback:${notification.type || "unknown"}:${
    notification.matchId || ""
  }:${notification.recoveryId || ""}:${notification.postId || ""}:${
    notification.createdAt || ""
  }:${notification.message || ""}`;
}

/**
 * Deduplicates notifications and orders newest-first.
 */
export function dedupeNotifications(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const result = [];

  const sorted = [...list].sort(
    (a, b) => new Date(b?.createdAt || 0) - new Date(a?.createdAt || 0)
  );

  for (const item of sorted) {
    const key = getNotificationKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }

  return result;
}

/**
 * Merges a newly received Socket.IO notification into an existing list without
 * introducing duplicates when polling (GET /me) is also active.
 */
export function mergeIncomingNotification(existingList, incoming) {
  if (!incoming || typeof incoming !== "object") {
    return dedupeNotifications(existingList);
  }
  return dedupeNotifications([incoming, ...(existingList || [])]);
}
