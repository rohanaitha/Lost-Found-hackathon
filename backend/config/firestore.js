import { getFirestore, getFirebaseStatus } from "./firebase.js";

/**
 * Canonical Firestore collections for the AI workflow.
 * Existing users, profiles, reports and chats remain in MongoDB.
 */
export const FIRESTORE_COLLECTIONS = Object.freeze({
  AI_ANALYSES:
    process.env.FIRESTORE_COLLECTION_AI_ANALYSES || "ai_analyses",
  AI_MATCHES: process.env.FIRESTORE_COLLECTION_AI_MATCHES || "ai_matches",
  VERIFICATION_SESSIONS:
    process.env.FIRESTORE_COLLECTION_VERIFICATION_SESSIONS ||
    "verification_sessions",
  RECOVERY_TIMELINES:
    process.env.FIRESTORE_COLLECTION_RECOVERY_TIMELINES ||
    "recovery_timelines",
});

/**
 * Returns a Firestore instance or throws a descriptive error if unconfigured.
 */
export function requireFirestore() {
  const db = getFirestore();
  if (!db) {
    throw new Error(
      "Firestore is not configured. Set Firebase Admin credentials in backend/.env."
    );
  }
  return db;
}

/**
 * Returns a Firestore CollectionReference for one of FIRESTORE_COLLECTIONS.
 */
export function getCollectionRef(collectionName) {
  const allowed = new Set(Object.values(FIRESTORE_COLLECTIONS));
  if (!allowed.has(collectionName)) {
    throw new Error(`Unknown Firestore collection: ${collectionName}`);
  }
  return requireFirestore().collection(collectionName);
}

/**
 * Checks Firestore readiness without leaking credentials or creating documents.
 */
export async function checkFirestoreHealth() {
  const status = getFirebaseStatus();
  if (!status.configured) {
    return {
      configured: false,
      reachable: false,
      credentialSource: status.credentialSource,
      collections: Object.values(FIRESTORE_COLLECTIONS),
      ...(status.error ? { error: status.error } : {}),
    };
  }

  try {
    const db = getFirestore();
    const timeoutMs = 4000;
    await Promise.race([
      db.collection(FIRESTORE_COLLECTIONS.AI_ANALYSES).limit(1).get(),
      new Promise((_, reject) => {
        const t = setTimeout(
          () => reject(new Error("Firestore health check timed out")),
          timeoutMs
        );
        if (typeof t.unref === "function") t.unref();
      }),
    ]);
    return {
      configured: true,
      reachable: true,
      credentialSource: status.credentialSource,
      collections: Object.values(FIRESTORE_COLLECTIONS),
    };
  } catch {
    return {
      configured: true,
      reachable: false,
      credentialSource: status.credentialSource,
      collections: Object.values(FIRESTORE_COLLECTIONS),
      error: "Firestore connectivity check failed",
    };
  }
}
