import { initializeApp, getApps, getApp, cert } from "firebase-admin/app";
import { getFirestore as getAdminFirestore } from "firebase-admin/firestore";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = import.meta.url
  ? path.dirname(fileURLToPath(import.meta.url))
  : typeof __dirname === "string"
    ? __dirname
    : process.cwd();
const BACKEND_ROOT = path.resolve(currentDir, "..");

let initialized = false;
let firestoreInstance = null;
let firebaseApp = null;
let credentialSource = "none";
let initErrorMessage = null;

function resolveCredentialFilePath(rawPath) {
  const trimmed = String(rawPath || "").trim();
  if (!trimmed) return null;

  const candidates = path.isAbsolute(trimmed)
    ? [trimmed]
    : [path.resolve(BACKEND_ROOT, trimmed)];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves Firebase Admin credentials from environment variables without
 * exposing any secret values or auto-decoding undocumented formats.
 */
export function resolveFirebaseCredentials(env = process.env) {
  const serviceAccountJson = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (serviceAccountJson) {
    const parsed = JSON.parse(serviceAccountJson);
    if (typeof parsed.private_key === "string") {
      parsed.private_key = parsed.private_key.replace(/\\n/g, "\n");
    }
    return {
      source: "service_account_json",
      credential: cert(parsed),
      projectId: parsed.project_id || env.FIREBASE_PROJECT_ID?.trim(),
    };
  }

  const projectId = env.FIREBASE_PROJECT_ID?.trim();
  const clientEmail = env.FIREBASE_CLIENT_EMAIL?.trim();
  const privateKey = env.FIREBASE_PRIVATE_KEY;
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
    env.FIREBASE_SERVICE_ACCOUNT_PATH ||
    env.GOOGLE_APPLICATION_CREDENTIALS ||
    ""
  ).trim();
  if (credPath) {
    const resolvedPath = resolveCredentialFilePath(credPath);
    if (!resolvedPath) {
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
export function initFirebaseAdmin(options = {}) {
  const useCustomDeps = Boolean(
    options.resolveCredentials ||
      options.initializeAppFn ||
      options.getFirestoreFn ||
      options.getAppsFn
  );

  if (!useCustomDeps && initialized && firestoreInstance) {
    return { configured: true, credentialSource };
  }

  const getAppsFn = options.getAppsFn || getApps;
  const getAppFn = options.getAppFn || getApp;
  const initializeAppFn = options.initializeAppFn || initializeApp;
  const getFirestoreFn = options.getFirestoreFn || getAdminFirestore;
  const resolveFn = options.resolveCredentials || resolveFirebaseCredentials;

  try {
    const existingApps = getAppsFn();
    if (existingApps.length > 0) {
      firebaseApp = getAppFn();
      firestoreInstance = getFirestoreFn(firebaseApp);
      initialized = true;
      initErrorMessage = null;
      if (credentialSource === "none") credentialSource = "existing_app";
      return { configured: true, credentialSource };
    }

    const resolved = resolveFn(options.env || process.env);
    if (!resolved) {
      credentialSource = "none";
      firestoreInstance = null;
      firebaseApp = null;
      initialized = true;
      initErrorMessage = null;
      return { configured: false, credentialSource };
    }

    firebaseApp = initializeAppFn({
      credential: resolved.credential,
      ...(resolved.projectId ? { projectId: resolved.projectId } : {}),
    });

    firestoreInstance = getFirestoreFn(firebaseApp);
    if (typeof firestoreInstance?.settings === "function") {
      firestoreInstance.settings({ ignoreUndefinedProperties: true });
    }
    credentialSource = resolved.source;
    initErrorMessage = null;
    initialized = true;

    return { configured: true, credentialSource };
  } catch {
    // Keep error generic so credential fragments are never leaked.
    credentialSource = "error";
    firestoreInstance = null;
    firebaseApp = null;
    initialized = true;
    initErrorMessage =
      "Firebase initialization failed; check credential configuration";
    console.error("Firebase Admin initialization error (details redacted).");
    return { configured: false, credentialSource };
  }
}

export function _resetFirebaseStateForTests() {
  initialized = false;
  firestoreInstance = null;
  firebaseApp = null;
  credentialSource = "none";
  initErrorMessage = null;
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
