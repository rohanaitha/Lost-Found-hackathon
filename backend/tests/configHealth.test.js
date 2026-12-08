import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

import { BACKEND_ROOT, ENV_PATH } from "../config/env.js";
import { createCorsOptions, getAllowedOrigins } from "../config/cors.js";
import {
  _resetFirebaseStateForTests,
  initFirebaseAdmin,
  resolveFirebaseCredentials,
} from "../config/firebase.js";
import {
  _resetMongoStatusForTests,
  connectMongoWithRetry,
  createMongoReadyMiddleware,
  ensureMongoConnected,
  getMongoStatus,
  sanitizeMongoError,
} from "../config/mongo.js";
import { getHealth } from "../controllers/HealthController.js";

// Generate a throwaway RSA keypair in-memory strictly for cert() unit testing (not a real credential)
const { privateKey: TEST_PEM } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

test("env.js resolves and loads backend/.env in an isolated child process even when cwd is outside backend", () => {
  assert.equal(path.basename(BACKEND_ROOT), "backend");
  assert.equal(ENV_PATH, path.resolve(BACKEND_ROOT, ".env"));

  const envModuleUrl = pathToFileURL(
    path.resolve(BACKEND_ROOT, "config", "env.js")
  ).href;

  const cleanEnv = { ...process.env };
  delete cleanEnv.PORT;
  delete cleanEnv.MONGO_URI;
  delete cleanEnv.JWT_SECRET;
  delete cleanEnv.CLOUD_NAME;

  const script = `
    import { ENV_PATH } from ${JSON.stringify(envModuleUrl)};
    console.log(JSON.stringify({
      cwd: process.cwd(),
      envPath: ENV_PATH,
      hasPort: Boolean(process.env.PORT),
      hasMongoUri: Boolean(process.env.MONGO_URI),
      hasJwtSecret: Boolean(process.env.JWT_SECRET),
      hasCloudName: Boolean(process.env.CLOUD_NAME)
    }));
  `;

  const stdout = execFileSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      cwd: os.tmpdir(),
      env: cleanEnv,
      encoding: "utf8",
    }
  );

  const parsed = JSON.parse(stdout.trim().split("\n").pop());
  assert.equal(
    path.resolve(parsed.cwd),
    path.resolve(os.tmpdir())
  );
  assert.equal(parsed.envPath, ENV_PATH);
  if (fs.existsSync(ENV_PATH)) {
    assert.equal(parsed.hasPort, true);
    assert.equal(parsed.hasMongoUri, true);
    assert.equal(parsed.hasJwtSecret, true);
    assert.equal(parsed.hasCloudName, true);
  }
});

test("resolveFirebaseCredentials supports all three documented formats, relative BACKEND_ROOT paths, and rejects missing files", () => {
  const escapedPem = TEST_PEM.replace(/\n/g, "\\n");

  // 1. FIREBASE_SERVICE_ACCOUNT_JSON
  const jsonCred = resolveFirebaseCredentials({
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      type: "service_account",
      project_id: "demo-proj-json",
      client_email: "sa@demo-proj-json.iam.gserviceaccount.com",
      private_key: escapedPem,
    }),
  });
  assert.equal(jsonCred.source, "service_account_json");
  assert.equal(jsonCred.projectId, "demo-proj-json");

  // 2. Individual env fields
  const fieldCred = resolveFirebaseCredentials({
    FIREBASE_PROJECT_ID: "demo-proj-fields",
    FIREBASE_CLIENT_EMAIL: "sa@demo-proj-fields.iam.gserviceaccount.com",
    FIREBASE_PRIVATE_KEY: escapedPem,
  });
  assert.equal(fieldCred.source, "env_fields");
  assert.equal(fieldCred.projectId, "demo-proj-fields");

  // 3. Absolute file path & relative path resolved against BACKEND_ROOT when cwd differs
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lf-fb-test-"));
  const credFile = path.join(tmpDir, "sa.json");
  const relName = `.tmp-test-sa-${process.pid}-${Date.now()}.json`;
  const backendRelFile = path.join(BACKEND_ROOT, relName);

  const sampleFileContent = JSON.stringify({
    type: "service_account",
    project_id: "demo-proj-file",
    client_email: "sa@demo-proj-file.iam.gserviceaccount.com",
    private_key: TEST_PEM,
  });
  fs.writeFileSync(credFile, sampleFileContent, "utf8");
  fs.writeFileSync(backendRelFile, sampleFileContent, "utf8");

  const origCwd = process.cwd();
  try {
    const fileCred = resolveFirebaseCredentials({
      FIREBASE_SERVICE_ACCOUNT_PATH: credFile,
    });
    assert.equal(fileCred.source, "credentials_file");
    assert.equal(fileCred.projectId, "demo-proj-file");

    const gacCred = resolveFirebaseCredentials({
      GOOGLE_APPLICATION_CREDENTIALS: credFile,
    });
    assert.equal(gacCred.source, "credentials_file");
    assert.equal(gacCred.projectId, "demo-proj-file");

    // Change cwd to os.tmpdir() so relative path ONLY exists under BACKEND_ROOT
    process.chdir(os.tmpdir());
    const relCred = resolveFirebaseCredentials({
      FIREBASE_SERVICE_ACCOUNT_PATH: relName,
    });
    assert.equal(relCred.source, "credentials_file");
    assert.equal(relCred.projectId, "demo-proj-file");

    assert.throws(
      () =>
        resolveFirebaseCredentials({
          FIREBASE_SERVICE_ACCOUNT_PATH: path.join(tmpDir, "does-not-exist.json"),
        }),
      /not found/i
    );
  } finally {
    process.chdir(origCwd);
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(backendRelFile, { force: true });
  }

  // 4. Unconfigured returns null
  assert.equal(resolveFirebaseCredentials({}), null);
});

test("initFirebaseAdmin succeeds with mocked SDK and redacts invalid credential errors", () => {
  _resetFirebaseStateForTests();
  const fakeApp = { name: "[DEFAULT]" };
  let settingsCalled = false;

  const okRes = initFirebaseAdmin({
    getAppsFn: () => [],
    resolveCredentials: () => ({
      source: "env_fields",
      credential: { fake: true },
      projectId: "mock-proj",
    }),
    initializeAppFn: () => fakeApp,
    getFirestoreFn: () => ({
      settings() {
        settingsCalled = true;
      },
    }),
  });
  assert.equal(okRes.configured, true);
  assert.equal(okRes.credentialSource, "env_fields");
  assert.equal(settingsCalled, true);

  _resetFirebaseStateForTests();
  const errRes = initFirebaseAdmin({
    getAppsFn: () => [],
    resolveCredentials: () => {
      throw new Error("Sensitive private_key leak -----BEGIN PRIVATE KEY-----");
    },
  });
  assert.equal(errRes.configured, false);
  assert.equal(errRes.credentialSource, "error");
  _resetFirebaseStateForTests();
});

test("sanitizeMongoError whitelists codes and never exposes arbitrary error codes, URIs, credentials, or hostnames", () => {
  const srvErr = new Error(
    "querySrv ENOTFOUND _mongodb._tcp.secret-cluster.mongodb.net mongodb+srv://admin:supersecret@secret-cluster.mongodb.net/db"
  );
  srvErr.code = "ENOTFOUND";
  const safeSrv = sanitizeMongoError(srvErr);
  assert.equal(safeSrv.code, "ENOTFOUND");
  assert.equal(safeSrv.message, "MongoDB DNS lookup failed");
  assert.equal(safeSrv.message.includes("supersecret"), false);
  assert.equal(safeSrv.message.includes("secret-cluster"), false);

  const authErr = new Error("bad auth : authentication failed for user bob");
  const safeAuth = sanitizeMongoError(authErr);
  assert.equal(safeAuth.code, "AUTH_FAILED");
  assert.equal(safeAuth.message, "MongoDB authentication failed");

  // Unknown/arbitrary error code containing sensitive text must map to MONGO_CONNECTION_FAILED
  const sensitiveCodeErr = new Error("unexpected failure with secret_value");
  sensitiveCodeErr.code = "LEAK_mongodb+srv://user:pass@internal.host/prod";
  const safeUnknown = sanitizeMongoError(sensitiveCodeErr);
  assert.equal(safeUnknown.code, "MONGO_CONNECTION_FAILED");
  assert.equal(safeUnknown.message, "MongoDB connection failed");
  assert.equal(safeUnknown.code.includes("LEAK"), false);
  assert.equal(safeUnknown.code.includes("pass"), false);
  assert.equal(safeUnknown.message.includes("secret_value"), false);
});

test("connectMongoWithRetry uses bounded exponential backoff and succeeds on retry", async () => {
  _resetMongoStatusForTests();

  const missingRes = await connectMongoWithRetry({ uri: "" });
  assert.equal(missingRes.connected, false);
  assert.equal(missingRes.errorCode, "MISSING_MONGO_URI");
  assert.equal(getMongoStatus().attempts, 0);

  _resetMongoStatusForTests();
  const delays = [];
  let calls = 0;
  const failRes = await connectMongoWithRetry({
    uri: "mongodb://mock-host/db",
    maxRetries: 3,
    baseDelayMs: 10,
    connectFn: async () => {
      calls++;
      const e = new Error("querySrv ENOTFOUND _mongodb._tcp.example.net");
      e.code = "ENOTFOUND";
      throw e;
    },
    sleepFn: async (ms) => {
      delays.push(ms);
    },
  });

  assert.equal(failRes.connected, false);
  assert.equal(calls, 4);
  assert.deepEqual(delays, [10, 20, 40]);
  assert.equal(getMongoStatus().retrying, false);
  assert.equal(getMongoStatus().errorCode, "ENOTFOUND");

  _resetMongoStatusForTests();
  let attemptIdx = 0;
  const retryOk = await connectMongoWithRetry({
    uri: "mongodb://mock-host/db",
    maxRetries: 3,
    baseDelayMs: 5,
    connectFn: async () => {
      attemptIdx++;
      if (attemptIdx < 2) {
        const e = new Error("connect ECONNREFUSED 127.0.0.1:27017");
        e.code = "ECONNREFUSED";
        throw e;
      }
    },
    sleepFn: async () => { },
  });
  assert.equal(retryOk.connected, true);
  assert.equal(retryOk.attempts, 2);
  assert.equal(getMongoStatus().retrying, false);
  assert.equal(getMongoStatus().errorCode, undefined);

  _resetMongoStatusForTests();
});

test("HealthController preserves response structure and never leaks MONGO_URI", async () => {
  const prevPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  const prevGac = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const prevJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_PATH;
  delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
  delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;

  _resetFirebaseStateForTests();
  _resetMongoStatusForTests();

  const req = {};
  const res = {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };

  try {
    await getHealth(req, res);

    assert.equal(res.statusCode, 503);
    assert.equal(res.body.status, "degraded");
    assert.equal(res.body.services.mongodb.connected, false);
    assert.equal(res.body.services.mongodb.state, "disconnected");
    assert.ok("firestore" in res.body.services);
    assert.ok("cloudinary" in res.body.services);
    assert.ok("gemini" in res.body.services);
    assert.ok("jwt" in res.body.services);
    assert.ok("config" in res.body);

    const serialized = JSON.stringify(res.body);
    if (process.env.MONGO_URI) {
      assert.equal(serialized.includes(process.env.MONGO_URI), false);
    }
  } finally {
    if (prevPath !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_PATH = prevPath;
    if (prevGac !== undefined) process.env.GOOGLE_APPLICATION_CREDENTIALS = prevGac;
    if (prevJson !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevJson;
    _resetFirebaseStateForTests();
  }
});

test("connectMongoWithRetry fails fast on AUTH_FAILED and ensureMongoConnected deduplicates concurrent calls", async () => {
  _resetMongoStatusForTests();

  let authCalls = 0;
  const authDelays = [];
  const authRes = await connectMongoWithRetry({
    uri: "mongodb://mock-host/db",
    maxRetries: 3,
    baseDelayMs: 50,
    connectFn: async () => {
      authCalls++;
      const err = new Error("bad auth : authentication failed");
      err.code = 8000;
      throw err;
    },
    sleepFn: async (ms) => {
      authDelays.push(ms);
    },
  });

  assert.equal(authRes.connected, false);
  assert.equal(authRes.errorCode, "AUTH_FAILED");
  assert.equal(authCalls, 1);
  assert.deepEqual(authDelays, []);
  assert.equal(getMongoStatus().retrying, false);

  // Single-flight deduplication via ensureMongoConnected + middleware
  _resetMongoStatusForTests();
  let ready = 0;
  let connectCount = 0;
  let releaseConnect;
  const pendingConnect = new Promise((resolve) => {
    releaseConnect = resolve;
  });

  const p1 = ensureMongoConnected({
    uri: "mongodb://mock-host/db",
    connectFn: async () => {
      connectCount++;
      await pendingConnect;
      ready = 1;
    },
  });
  const p2 = ensureMongoConnected({
    uri: "mongodb://mock-host/db",
    connectFn: async () => {
      connectCount++;
    },
  });

  const mw = createMongoReadyMiddleware({
    getReadyState: () => ready,
  });

  let nextCalled = false;
  const routePromise = mw(
    { method: "POST", path: "/login" },
    {
      status() {
        throw new Error("Should not return 503 when in-flight connection succeeds");
      },
    },
    () => {
      nextCalled = true;
    }
  );

  releaseConnect();
  const [r1, r2] = await Promise.all([p1, p2, routePromise]);
  assert.equal(connectCount, 1);
  assert.equal(r1.connected, true);
  assert.equal(r2.connected, true);
  assert.equal(nextCalled, true);

  // Fail fast with 503 when disconnected (avoids 10s Mongoose buffering timeout)
  _resetMongoStatusForTests();
  for (const skipPath of ["/", "/health", "/health/config"]) {
    let skippedNext = false;
    await mw({ method: "GET", path: skipPath }, {}, () => {
      skippedNext = true;
    });
    assert.equal(skippedNext, true, `Expected ${skipPath} to bypass DB gate`);
  }

  const failMw = createMongoReadyMiddleware({
    getReadyState: () => 0,
  });
  const failRes = {
    statusCode: 200,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
  let failNext = false;
  await failMw({ method: "POST", path: "/login" }, failRes, () => {
    failNext = true;
  });
  assert.equal(failNext, false);
  assert.equal(failRes.statusCode, 503);
  assert.ok(failRes.body.msg);

  _resetMongoStatusForTests();
});

test("env.js and firebase.js do not throw ERR_INVALID_ARG_TYPE when import.meta.url is undefined in CJS bundles", () => {
  for (const relPath of ["config/env.js", "config/firebase.js"]) {
    const src = fs.readFileSync(path.resolve(BACKEND_ROOT, relPath), "utf8");
    const cjsSimulated = src
      .replace(/^\s*import\s+[\s\S]*?;\s*$/gm, "")
      .replace(/\bexport\s+/g, "")
      .replace(/\bimport\.meta\.url\b/g, "undefined");

    const script = `
      const path = require("node:path");
      const fs = require("node:fs");
      const { fileURLToPath } = require("node:url");
      const dotenv = { config: () => ({}) };
      const initializeApp = () => ({}), getApps = () => [], getApp = () => ({}), cert = () => ({}), getAdminFirestore = () => ({});
      ${cjsSimulated}
      console.log("CJS_OK:" + BACKEND_ROOT);
    `;
    const out = execFileSync(process.execPath, ["-e", script], {
      cwd: BACKEND_ROOT,
      encoding: "utf8",
    });
    assert.ok(out.includes("CJS_OK:"), `Expected CJS simulation to succeed for ${relPath}`);
  }
});

test("CORS allowlist includes deployed Vercel frontend and optional FRONTEND_URL overrides", () => {
  const defaults = getAllowedOrigins({});
  assert.ok(defaults.includes("https://lost-found-hackathon.vercel.app"));
  assert.ok(defaults.includes("https://lost-found-one-omega.vercel.app"));
  assert.ok(defaults.includes("http://localhost:5173"));

  const opts = createCorsOptions({
    FRONTEND_URL: "https://custom-app.example.com, https://lost-found-hackathon.vercel.app",
  });
  assert.equal(opts.credentials, true);
  assert.ok(opts.origin.includes("https://custom-app.example.com"));
  assert.equal(
    opts.origin.filter((o) => o === "https://lost-found-hackathon.vercel.app").length,
    1
  );
});
