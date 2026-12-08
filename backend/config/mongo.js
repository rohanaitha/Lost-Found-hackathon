import mongoose from "mongoose";

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_BASE_DELAY_MS = 2000;
const SERVER_SELECTION_TIMEOUT_MS = 5000;

let mongoState = {
  attempts: 0,
  maxAttempts: DEFAULT_MAX_RETRIES + 1,
  retrying: false,
  lastAttemptAt: null,
  lastErrorCode: null,
  lastError: null,
};

const SAFE_ERROR_CODES = Object.freeze({
  MISSING_MONGO_URI: "MISSING_MONGO_URI",
  ENOTFOUND: "ENOTFOUND",
  ECONNREFUSED: "ECONNREFUSED",
  ETIMEDOUT: "ETIMEDOUT",
  SERVER_SELECTION_TIMEOUT: "SERVER_SELECTION_TIMEOUT",
  AUTH_FAILED: "AUTH_FAILED",
  MONGO_CONNECTION_FAILED: "MONGO_CONNECTION_FAILED",
});

/**
 * Conservatively maps MongoDB connection errors to whitelisted, generic,
 * non-sensitive diagnostics so connection strings, hostnames, credentials,
 * arbitrary error codes, and env values are never logged or exposed.
 */
export function sanitizeMongoError(err) {
  if (!err) return { code: null, message: null };

  const rawCode = typeof err.code === "string" || typeof err.code === "number"
    ? String(err.code)
    : "";
  const rawMsg = String(err.message || "");
  const name = String(err.name || "");

  if (rawCode === SAFE_ERROR_CODES.MISSING_MONGO_URI) {
    return {
      code: SAFE_ERROR_CODES.MISSING_MONGO_URI,
      message: "MONGO_URI is not configured",
    };
  }
  if (rawCode === SAFE_ERROR_CODES.ENOTFOUND || /querySrv\s+ENOTFOUND/i.test(rawMsg)) {
    return {
      code: SAFE_ERROR_CODES.ENOTFOUND,
      message: "MongoDB DNS lookup failed",
    };
  }
  if (rawCode === SAFE_ERROR_CODES.ECONNREFUSED || /ECONNREFUSED/i.test(rawMsg)) {
    return {
      code: SAFE_ERROR_CODES.ECONNREFUSED,
      message: "MongoDB connection refused",
    };
  }
  if (rawCode === SAFE_ERROR_CODES.ETIMEDOUT) {
    return {
      code: SAFE_ERROR_CODES.ETIMEDOUT,
      message: "MongoDB server selection timed out",
    };
  }
  if (name === "MongoServerSelectionError" || /timed out/i.test(rawMsg)) {
    return {
      code: SAFE_ERROR_CODES.SERVER_SELECTION_TIMEOUT,
      message: "MongoDB server selection timed out",
    };
  }
  if (/auth/i.test(rawMsg) || rawCode === "8000" || rawCode === "18") {
    return {
      code: SAFE_ERROR_CODES.AUTH_FAILED,
      message: "MongoDB authentication failed",
    };
  }

  return {
    code: SAFE_ERROR_CODES.MONGO_CONNECTION_FAILED,
    message: "MongoDB connection failed",
  };
}

export function getMongoStatus() {
  const readyState = mongoose.connection.readyState;
  const connected = readyState === 1;
  return {
    connected,
    readyState,
    attempts: mongoState.attempts,
    maxAttempts: mongoState.maxAttempts,
    retrying: mongoState.retrying,
    lastAttemptAt: mongoState.lastAttemptAt,
    ...(!connected && mongoState.lastError
      ? {
          errorCode: mongoState.lastErrorCode,
          error: mongoState.lastError,
        }
      : {}),
  };
}

let inFlightConnection = null;

export function _resetMongoStatusForTests() {
  inFlightConnection = null;
  mongoState = {
    attempts: 0,
    maxAttempts: DEFAULT_MAX_RETRIES + 1,
    retrying: false,
    lastAttemptAt: null,
    lastErrorCode: null,
    lastError: null,
  };
}

/**
 * Connects to MongoDB with bounded exponential backoff. Never logs MONGO_URI
 * or credentials, and never blocks Express startup.
 */
export async function connectMongoWithRetry({
  uri = process.env.MONGO_URI,
  maxRetries = DEFAULT_MAX_RETRIES,
  baseDelayMs = DEFAULT_BASE_DELAY_MS,
  connectFn = (u, opts) => mongoose.connect(u, opts),
  sleepFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) {
  mongoState.maxAttempts = maxRetries + 1;

  if (!uri || !String(uri).trim()) {
    mongoState.retrying = false;
    mongoState.lastAttemptAt = new Date().toISOString();
    mongoState.lastErrorCode = "MISSING_MONGO_URI";
    mongoState.lastError = "MONGO_URI is not configured";
    console.error("MongoDB connection skipped: MONGO_URI is not configured.");
    return {
      connected: false,
      attempts: 0,
      errorCode: mongoState.lastErrorCode,
      error: mongoState.lastError,
    };
  }

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    mongoState.attempts = attempt;
    mongoState.lastAttemptAt = new Date().toISOString();

    try {
      await connectFn(uri, {
        serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS,
      });
      mongoState.retrying = false;
      mongoState.lastErrorCode = null;
      mongoState.lastError = null;
      console.log("mongo connection success");
      return { connected: true, attempts: attempt };
    } catch (err) {
      const safe = sanitizeMongoError(err);
      mongoState.lastErrorCode = safe.code;
      mongoState.lastError = safe.message;
      console.error(
        `MongoDB connection attempt ${attempt}/${maxRetries + 1} failed (${safe.code}): ${safe.message}`
      );

      // Authentication errors will not resolve with short backoff retries.
      if (safe.code === SAFE_ERROR_CODES.AUTH_FAILED) {
        mongoState.retrying = false;
        break;
      }

      if (attempt <= maxRetries) {
        mongoState.retrying = true;
        const delay = baseDelayMs * Math.pow(2, attempt - 1);
        await sleepFn(delay);
      } else {
        mongoState.retrying = false;
      }
    }
  }

  return {
    connected: false,
    attempts: mongoState.attempts,
    errorCode: mongoState.lastErrorCode,
    error: mongoState.lastError,
  };
}

/**
 * Single-flight connection helper so concurrent startup/serverless requests
 * share one in-flight connection attempt and avoid Mongoose buffering timeouts.
 */
export async function ensureMongoConnected(options = {}) {
  if (mongoose.connection.readyState === 1) {
    return { connected: true, attempts: mongoState.attempts };
  }
  if (inFlightConnection) {
    return inFlightConnection;
  }

  inFlightConnection = connectMongoWithRetry(options).finally(() => {
    inFlightConnection = null;
  });
  return inFlightConnection;
}

/**
 * Express middleware that waits for any active MongoDB connection attempt and
 * fails fast with 503 instead of letting Mongoose queries buffer for 10s.
 */
export function createMongoReadyMiddleware({
  reconnectOnRequest = false,
  getReadyState = () => mongoose.connection.readyState,
  ensureConnectedFn = ensureMongoConnected,
} = {}) {
  return async (req, res, next) => {
    if (
      req.method === "OPTIONS" ||
      req.path === "/" ||
      req.path === "/health" ||
      req.path === "/health/config" ||
      req.path === "/socket.io" ||
      req.path === "/socket.io/"
    ) {
      return next();
    }

    if (getReadyState() === 1) {
      return next();
    }

    if (inFlightConnection || reconnectOnRequest) {
      await ensureConnectedFn(
        inFlightConnection ? undefined : { maxRetries: 0 }
      );
    }

    if (getReadyState() === 1) {
      return next();
    }

    return res.status(503).json({
      msg: "Database unavailable. Please try again shortly.",
      errorCode: mongoState.lastErrorCode || SAFE_ERROR_CODES.MONGO_CONNECTION_FAILED,
    });
  };
}
