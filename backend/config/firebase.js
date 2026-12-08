import { initializeApp, getApps, getApp, cert } from "firebase-admin/app";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import fs from "fs";
import path from "path";

let initialized = false;
let firestoreInstance = null;
let firebaseApp = null;
let credentialSource = "none";
let initErrorMessage = null;

/**
 * Resolves Firebase Admin credentials from environment variables without
 * exposing any secret values.
 */
function resolveCredentials() {
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (serviceAccountJson) {
    const parsed = JSON.parse(serviceAccountJson);
    if (typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    return {
      source: "service_account_json",
      credential: cert(parsed),
      projectId: parsed.project_id || process.env.FIREBASE_PROJECT_ID,
    };
  }

  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (projectId && clientEmail && privateKey) {
    return {
      source: "env_fields",
      credential: cert({
        projectId,
        clientEmail,
        privateKey: privateKey.replace(/\\n/g, "\n"),
      }),
      projectId,
    };
  }

  const credPath = (
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
    ""
  ).trim();
  if (credPath) {
    const resolvedPath = path.resolve(credPath);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error("Configured Firebase credentials file was not found");
    }
    const raw = fs.readFileSync(resolvedPath, "utf8");
    const parsed = JSON.parse(raw);
    if (typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    return {
      source: "credentials_file",
      credential: cert(parsed),
      projectId: parsed.project_id || projectId,
    };
  }

  return null;
}

/**
 * Initializes Firebase Admin idempotently. If credentials are not configured yet,
 * startup continues cleanly and Firestore remains unavailable until configured.
 */
export function initFirebaseAdmin() {
  if (initialized && firestoreInstance) {
    return { configured: true, credentialSource };
  }

  try {
    const existingApps = getApps();
    if (existingApps.length > 0) {
      firebaseApp = getApp();
      firestoreInstance = getAdminFirestore(firebaseApp);
      initialized = true;
      initErrorMessage = null;
      if (credentialSource === "none") credentialSource = "existing_app";
      return { configured: true, credentialSource };
    }

    const resolved = resolveCredentials();
    if (!resolved) {
      credentialSource = "none";
      firestoreInstance = null;
      firebaseApp = null;
      initialized = true;
      initErrorMessage = null;
      return { configured: false, credentialSource };
    }

    firebaseApp = initializeApp({
      credential: resolved.credential,
      ...(resolved.projectId ? { projectId: resolved.projectId } : {}),
    });

    firestoreInstance = getAdminFirestore(firebaseApp);
    firestoreInstance.settings({ ignoreUndefinedProperties: true });
    credentialSource = resolved.source;
    initErrorMessage = null;
    initialized = true;

    return { configured: true, credentialSource };
  } catch (err) {
    // Keep error generic so credential fragments are never leaked.
    credentialSource = "error";
    firestoreInstance = null;
    firebaseApp = null;
    initialized = true;
    initErrorMessage = err?.message
      ? "Firebase initialization failed; check credential configuration"
      : "Firebase initialization failed";
    console.error("Firebase Admin initialization error (details redacted).");
    return { configured: false, credentialSource };
  }
}

export function isFirebaseConfigured() {
  if (!initialized) {
    initFirebaseAdmin();
  }
  return Boolean(firestoreInstance);
}

export function getFirestore() {
  if (!initialized) {
    initFirebaseAdmin();
  }
  return firestoreInstance;
}

export function getFirebaseApp() {
  if (!initialized) {
    initFirebaseAdmin();
  }
  return firebaseApp;
}

/**
 * Returns non-sensitive Firebase configuration status for health checks.
 */
export function getFirebaseStatus() {
  if (!initialized) {
    initFirebaseAdmin();
  }
  return {
    configured: Boolean(firestoreInstance),
    credentialSource,
    hasError: Boolean(initErrorMessage),
    ...(initErrorMessage ? { error: initErrorMessage } : {}),
  };
}
