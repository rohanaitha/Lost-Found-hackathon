import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";

import {
  AiServiceError,
  fetchImageAsInlineData,
  isPrivateOrReservedIp,
  validatePublicImageUrl,
} from "../services/aiService.js";
import {
  analyzeReportWithVision,
  claimAnalysisLease,
  _getInFlightCount,
} from "../agents/visionIntelligenceAgent.js";
import {
  analyzeExistingReport,
  getReportAnalysis,
  sanitizeAnalysisForViewer,
} from "../controllers/AiController.js";
import authMiddleware from "../middleware/AuthMiddleware.js";
import ElectronicsReport from "../model/Electronics.js";

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

// ---------------------------------------------------------------------------
// 1. SSRF PROTECTION TESTS
// ---------------------------------------------------------------------------

test("isPrivateOrReservedIp blocks IPv4, IPv6, and IPv4-mapped internal ranges", () => {
  const blocked = [
    "127.0.0.1",
    "127.255.0.1",
    "0.0.0.0",
    "10.0.0.1",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.10",
    "169.254.169.254",
    "100.64.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.5",
  ];
  for (const ip of blocked) {
    assert.equal(isPrivateOrReservedIp(ip), true, `Expected blocked IP: ${ip}`);
  }

  const allowed = ["8.8.8.8", "104.16.249.249", "2606:4700:4700::1111"];
  for (const ip of allowed) {
    assert.equal(isPrivateOrReservedIp(ip), false, `Expected public IP: ${ip}`);
  }
});

test("validatePublicImageUrl blocks localhost, internal hosts, DNS-to-private IPs, ports, and credentials", async () => {
  const badUrls = [
    "http://localhost/secret.png",
    "http://127.0.0.1/secret.png",
    "http://[::1]/secret.png",
    "http://169.254.169.254/latest/meta-data/",
    "http://metadata.google.internal/computeMetadata/v1/",
    "https://user:pass@res.cloudinary.com/dsgytnn2w/image/upload/a.jpg",
    "https://res.cloudinary.com:8443/dsgytnn2w/image/upload/a.jpg",
    "file:///etc/passwd",
  ];

  for (const url of badUrls) {
    await assert.rejects(
      () => validatePublicImageUrl(url),
      (err) => err instanceof AiServiceError
    );
  }

  // Hostname whose DNS resolves to a private IP (DNS rebinding / internal DNS)
  await assert.rejects(
    () =>
      validatePublicImageUrl("https://evil.example.com/pic.png", {
        lookupFn: async () => [{ address: "10.0.0.42", family: 4 }],
      }),
    (err) => err instanceof AiServiceError && err.code === "SSRF_BLOCKED_IP"
  );

  // Mixed DNS records where one record is private must still be rejected
  await assert.rejects(
    () =>
      validatePublicImageUrl("https://dual.example.com/pic.png", {
        lookupFn: async () => [
          { address: "104.16.249.249", family: 4 },
          { address: "169.254.169.254", family: 4 },
        ],
      }),
    (err) => err instanceof AiServiceError && err.code === "SSRF_BLOCKED_IP"
  );

  // Legitimate Cloudinary URL resolving to public IP passes
  const valid = await validatePublicImageUrl(
    "https://res.cloudinary.com/dsgytnn2w/image/upload/sample.jpg",
    {
      lookupFn: async () => [{ address: "104.16.249.249", family: 4 }],
    }
  );
  assert.equal(valid.resolvedAddress, "104.16.249.249");
});

test("fetchImageAsInlineData rejects unsafe redirect destinations to private/metadata IPs", async () => {
  let redirectTargetHit = false;
  let hop1Url = "";

  const server = http.createServer((req, res) => {
    if (req.url === "/redirect-metadata.jpg") {
      res.writeHead(302, {
        Location: "http://169.254.169.254/latest/meta-data/",
      });
      res.end();
      return;
    }
    if (req.url === "/redirect-localhost.jpg") {
      res.writeHead(302, {
        Location: "http://localhost/internal.png",
      });
      res.end();
      return;
    }
    redirectTargetHit = true;
    res.writeHead(200, { "Content-Type": "image/png" });
    res.end(Buffer.from([1, 2, 3]));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    // 1. Direct requests to loopback and non-standard ports are blocked
    await assert.rejects(
      () => fetchImageAsInlineData("http://127.0.0.1/redirect-metadata.jpg"),
      (err) => err instanceof AiServiceError && err.code === "SSRF_BLOCKED_IP"
    );
    await assert.rejects(
      () => fetchImageAsInlineData(`http://127.0.0.1:${port}/redirect-metadata.jpg`),
      (err) => err instanceof AiServiceError && err.code === "UNSAFE_IMAGE_PORT"
    );

    // 2. End-to-end 302 redirect to 169.254.169.254 is blocked on hop 1 by real validator
    await assert.rejects(
      () =>
        fetchImageAsInlineData(
          `http://127.0.0.1:${port}/redirect-metadata.jpg`,
          5000,
          {
            validateUrlFn: async (url, ctx) => {
              if (ctx.hop === 0) {
                return {
                  parsedUrl: new URL(url),
                  resolvedAddress: "127.0.0.1",
                  resolvedFamily: 4,
                };
              }
              hop1Url = url;
              return validatePublicImageUrl(url);
            },
          }
        ),
      (err) => err instanceof AiServiceError && err.code === "SSRF_BLOCKED_IP"
    );
    assert.equal(hop1Url, "http://169.254.169.254/latest/meta-data/");

    // 3. End-to-end 302 redirect to localhost is blocked on hop 1 by real validator
    await assert.rejects(
      () =>
        fetchImageAsInlineData(
          `http://127.0.0.1:${port}/redirect-localhost.jpg`,
          5000,
          {
            validateUrlFn: async (url, ctx) => {
              if (ctx.hop === 0) {
                return {
                  parsedUrl: new URL(url),
                  resolvedAddress: "127.0.0.1",
                  resolvedFamily: 4,
                };
              }
              return validatePublicImageUrl(url);
            },
          }
        ),
      (err) => err instanceof AiServiceError && err.code === "SSRF_BLOCKED_HOST"
    );

    assert.equal(redirectTargetHit, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ---------------------------------------------------------------------------
// 2. AUTHORIZATION TESTS
// ---------------------------------------------------------------------------

test("authMiddleware rejects JWT missing user id", () => {
  const secret = process.env.JWT_SECRET || "defaultSecret";
  const badToken = jwt.sign({ email: "no-id@example.com" }, secret);
  const req = { headers: { authorization: `Bearer ${badToken}` } };
  const res = createMockRes();
  let nextCalled = false;

  authMiddleware(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(res.statusCode, 401);
});

test("POST /ai/analyze/:category/:id blocks non-owner with 403", async () => {
  const ownerId = new mongoose.Types.ObjectId();
  const otherUserId = new mongoose.Types.ObjectId();
  const reportId = new mongoose.Types.ObjectId();

  const origFindById = ElectronicsReport.findById;
  ElectronicsReport.findById = async () => ({
    _id: reportId,
    userId: ownerId,
    reportType: "lost",
    itemName: "Phone",
    description: "Lost phone",
    location: "Gate 1",
  });

  try {
    const req = {
      params: { category: "electronics", id: String(reportId) },
      user: { id: String(otherUserId) },
      query: {},
      body: {},
    };
    const res = createMockRes();

    await analyzeExistingReport(req, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.message, /not authorized/i);
  } finally {
    ElectronicsReport.findById = origFindById;
  }
});

test("GET /ai/analysis/:category/:id enforces report existence and strips sensitive fields for non-owners", async () => {
  const sampleRecord = {
    reportId: "r1",
    category: "docs",
    reportType: "lost",
    userId: "owner-1",
    profileId: "prof-1",
    status: "completed",
    hasImage: true,
    imageAnalyzed: true,
    analysisMode: "multimodal",
    lockToken: "secret-lock",
    lockExpiresAt: 999999999,
    error: null,
    analyzedAt: "2026-12-08T00:00:00.000Z",
    analysis: {
      itemType: "id card",
      summary: "Blue student ID card.",
      primaryColors: ["blue"],
      secondaryColors: ["white"],
      brandOrMaker: null,
      modelOrEdition: null,
      materials: ["plastic"],
      distinctiveMarks: ["Bent top left corner"],
      condition: "good",
      extractedText: ["ID-99887766"],
      semanticTags: ["id", "card"],
      locationHints: ["library"],
      confidence: 0.92,
      imageAnalyzed: true,
      analysisMode: "multimodal",
    },
  };

  const publicView = sanitizeAnalysisForViewer(sampleRecord, { isOwner: false });
  assert.equal(publicView.analysis.itemType, "id card");
  assert.equal("extractedText" in publicView.analysis, false);
  assert.equal("distinctiveMarks" in publicView.analysis, false);
  assert.equal("confidence" in publicView.analysis, false);
  assert.equal("userId" in publicView, false);
  assert.equal("lockToken" in publicView, false);

  const ownerView = sanitizeAnalysisForViewer(sampleRecord, { isOwner: true });
  assert.deepEqual(ownerView.analysis.extractedText, ["ID-99887766"]);
  assert.equal("lockToken" in ownerView, false);
  assert.equal("lockExpiresAt" in ownerView, false);

  // Returns 404 when MongoDB report does not exist
  const missingId = new mongoose.Types.ObjectId();
  const origFindById = ElectronicsReport.findById;
  ElectronicsReport.findById = () => ({
    select: async () => null,
  });

  try {
    const req = {
      params: { category: "electronics", id: String(missingId) },
      user: { id: "any-user" },
    };
    const res = createMockRes();
    await getReportAnalysis(req, res);
    assert.equal(res.statusCode, 404);
  } finally {
    ElectronicsReport.findById = origFindById;
  }
});

// ---------------------------------------------------------------------------
// 3. IDEMPOTENCY & SAFE RETRY TESTS
// ---------------------------------------------------------------------------

test("analyzeReportWithVision deduplicates concurrent in-flight calls", async () => {
  delete process.env.GEMINI_API_KEY;
  const report = {
    _id: new mongoose.Types.ObjectId(),
    reportType: "lost",
    itemName: "Watch",
    description: "Silver watch",
    location: "Hall",
  };

  const [r1, r2] = await Promise.all([
    analyzeReportWithVision(report, "accessories"),
    analyzeReportWithVision(report, "accessories"),
  ]);

  assert.equal(r1, r2); // Exact same Promise result shared via single-flight map
  assert.equal(_getInFlightCount(), 0);
});

test("claimAnalysisLease prevents concurrent duplicates, skips completed unless forced, and allows retrying failed/expired", async () => {
  let docData = null;

  const mockDocRef = {
    firestore: {
      async runTransaction(fn) {
        const tx = {
          async get() {
            return {
              exists: docData !== null,
              data: () => (docData ? { ...docData } : undefined),
            };
          },
          set(_ref, payload) {
            docData = { ...(docData || {}), ...payload };
          },
        };
        return fn(tx);
      },
    },
  };

  const base = { reportId: "r1", category: "clothes" };

  // 1. First claim succeeds
  const c1 = await claimAnalysisLease(mockDocRef, base, { nowMs: 1000, leaseMs: 60000 });
  assert.equal(c1.action, "run");
  assert.equal(c1.attemptCount, 1);

  // 2. Concurrent claim while active lease is held returns already_processing
  const c2 = await claimAnalysisLease(mockDocRef, base, { nowMs: 2000, leaseMs: 60000 });
  assert.equal(c2.action, "already_processing");

  // 3. Expired processing lease allows safe retry
  const c3 = await claimAnalysisLease(mockDocRef, base, { nowMs: 70000, leaseMs: 60000 });
  assert.equal(c3.action, "run");
  assert.equal(c3.attemptCount, 2);

  // 4. Failed status allows retry
  docData.status = "failed";
  docData.lockExpiresAt = null;
  const c4 = await claimAnalysisLease(mockDocRef, base, { nowMs: 71000, leaseMs: 60000 });
  assert.equal(c4.action, "run");
  assert.equal(c4.attemptCount, 3);

  // 5. Completed status returns existing without re-running unless force=true
  docData.status = "completed";
  docData.lockExpiresAt = null;
  const c5 = await claimAnalysisLease(mockDocRef, base, { nowMs: 72000, force: false });
  assert.equal(c5.action, "return_existing");

  const c6 = await claimAnalysisLease(mockDocRef, base, { nowMs: 72000, force: true });
  assert.equal(c6.action, "run");
  assert.equal(c6.attemptCount, 4);
});
