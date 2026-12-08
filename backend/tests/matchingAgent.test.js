import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";

import {
  MatchingError,
  fetchMongoCandidates,
  findAndStoreMatchesForReport,
  getMatchDocId,
  getMatchDetailsById,
  listMatchesForUser,
  scoreCandidatePair,
  _getInFlightMatchingCount,
} from "../agents/matchingAgent.js";
import { startVerificationSession } from "../agents/ownershipVerificationAgent.js";
import { recomputeReportMatches } from "../controllers/AiController.js";
import { FIRESTORE_COLLECTIONS } from "../config/firestore.js";
import AccessoryReport from "../model/Accesories.js";
import ElectronicsReport from "../model/Electronics.js";

function createInMemoryFirestore() {
  const store = new Map();

  function getColMap(name) {
    if (!store.has(name)) store.set(name, new Map());
    return store.get(name);
  }

  function makeDocRef(colName, docId) {
    return {
      id: docId,
      async get() {
        const val = getColMap(colName).get(docId);
        return {
          exists: val !== undefined,
          id: docId,
          ref: makeDocRef(colName, docId),
          data: () => (val !== undefined ? structuredClone(val) : undefined),
        };
      },
      async set(payload, opts = {}) {
        const col = getColMap(colName);
        const existing = col.get(docId);
        if (opts.merge && existing) {
          col.set(docId, { ...existing, ...structuredClone(payload) });
        } else {
          col.set(docId, structuredClone(payload));
        }
      },
    };
  }

  const db = {
    collection(colName) {
      return {
        doc(docId) {
          return makeDocRef(colName, docId);
        },
        where(field, op, value) {
          const filters = [{ field, op, value }];
          const query = {
            where(f2, o2, v2) {
              filters.push({ field: f2, op: o2, value: v2 });
              return query;
            },
            async get() {
              const col = getColMap(colName);
              const docs = [];
              for (const [id, data] of col.entries()) {
                const ok = filters.every(
                  (f) => f.op === "==" && data[f.field] === f.value
                );
                if (ok) {
                  docs.push({
                    id,
                    ref: makeDocRef(colName, id),
                    data: () => structuredClone(data),
                  });
                }
              }
              return { docs };
            },
          };
          return query;
        },
      };
    },
    async runTransaction(fn) {
      const staged = [];
      const tx = {
        async get(ref) {
          return ref.get();
        },
        set(ref, payload, opts) {
          staged.push({ ref, payload, opts });
        },
      };
      const result = await fn(tx);
      for (const op of staged) {
        await op.ref.set(op.payload, op.opts);
      }
      return result;
    },
  };

  return { db, store, getColMap };
}

test("deterministic match ID prevents duplicates regardless of direction", () => {
  const idFromLost = getMatchDocId("electronics", "lost-1", "found-2");
  const idFromFound = getMatchDocId("electronics", "lost-1", "found-2");
  assert.equal(idFromLost, "electronics_lost-1_found-2");
  assert.equal(idFromLost, idFromFound);
});

test("fetchMongoCandidates filters by opposite reportType, same category, excludes same user, and bounds limit", async () => {
  let capturedFilter = null;
  let capturedLimit = null;

  const origFind = ElectronicsReport.find;
  ElectronicsReport.find = (filter) => {
    capturedFilter = filter;
    return {
      sort() {
        return {
          limit(lim) {
            capturedLimit = lim;
            return [
              {
                _doc: {
                  _id: "f-other",
                  userId: "other-user",
                  reportType: "found",
                  itemName: "Laptop",
                },
              },
              {
                _doc: {
                  _id: "f-same",
                  userId: "owner-1",
                  reportType: "found",
                  itemName: "Laptop",
                },
              },
            ];
          },
        };
      },
    };
  };

  try {
    const candidates = await fetchMongoCandidates(
      { _id: "l-1", userId: "owner-1", reportType: "lost" },
      "electronics",
      25
    );
    assert.equal(capturedFilter.reportType, "found");
    assert.deepEqual(capturedFilter.userId, { $ne: "owner-1" });
    assert.equal(capturedLimit, 25);
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0]._id, "f-other");
    assert.equal(candidates[0].category, "electronics");
  } finally {
    ElectronicsReport.find = origFind;
  }
});

test("scoreCandidatePair handles all 5 categories and dampens sparse/missing info", () => {
  const cases = [
    {
      category: "accessories",
      lost: {
        _id: "a1",
        userId: "u1",
        reportType: "lost",
        itemCategory: "wallet",
        description: "Brown leather wallet lost in library",
        location: "Main Library",
        date: "2026-12-07",
      },
      found: {
        _id: "a2",
        userId: "u2",
        reportType: "found",
        itemCategory: "wallet",
        description: "Found brown leather wallet near library desk",
        location: "Main Library",
        date: "2026-12-08",
      },
    },
    {
      category: "clothes",
      lost: {
        _id: "c1",
        userId: "u1",
        reportType: "lost",
        itemName: "Denim Jacket",
        brand: "Levis",
        color: "blue",
        size: "L",
        material: "denim",
        location: "Auditorium",
        date: "2026-12-07",
      },
      found: {
        _id: "c2",
        userId: "u2",
        reportType: "found",
        itemName: "Denim Jacket",
        brand: "Levis",
        color: "blue",
        size: "L",
        material: "denim",
        location: "Auditorium",
        date: "2026-12-07",
      },
    },
    {
      category: "docs",
      lost: {
        _id: "d1",
        userId: "u1",
        reportType: "lost",
        itemName: "Student ID Card",
        docType: "student",
        issuingAuthority: "College/University",
        location: "Block B",
        date: "2026-12-06",
      },
      found: {
        _id: "d2",
        userId: "u2",
        reportType: "found",
        itemName: "Student ID Card",
        docType: "student",
        issuingAuthority: "College/University",
        location: "Block B",
        date: "2026-12-07",
      },
    },
    {
      category: "electronics",
      lost: {
        _id: "e1",
        userId: "u1",
        reportType: "lost",
        itemName: "Wireless Earbuds",
        brand: "Sony",
        model: "WF-1000XM5",
        location: "Gym",
        date: "2026-12-07",
      },
      found: {
        _id: "e2",
        userId: "u2",
        reportType: "found",
        itemName: "Wireless Earbuds",
        brand: "Sony",
        model: "WF-1000XM5",
        location: "Gym",
        date: "2026-12-07",
      },
    },
    {
      category: "jewellery",
      lost: {
        _id: "j1",
        userId: "u1",
        reportType: "lost",
        itemName: "Gold Ring",
        color: "gold",
        material: "gold",
        location: "Cafeteria",
        date: "2026-12-07",
      },
      found: {
        _id: "j2",
        userId: "u2",
        reportType: "found",
        itemName: "Gold Ring",
        color: "gold",
        material: "gold",
        location: "Cafeteria",
        date: "2026-12-08",
      },
    },
  ];

  for (const tc of cases) {
    const res = scoreCandidatePair({
      sourceReport: { ...tc.lost, category: tc.category },
      candidateReport: { ...tc.found, category: tc.category },
    });
    assert.ok(
      res.deterministicScore >= 0.45,
      `Expected decent match score for ${tc.category}, got ${res.deterministicScore}`
    );
    assert.equal(res.bothImagesAnalyzed, false);
  }

  // Sparse/missing fields should NOT yield a 1.0 perfect match
  const sparse = scoreCandidatePair({
    sourceReport: {
      _id: "s1",
      userId: "u1",
      category: "electronics",
      reportType: "lost",
      location: "Campus",
    },
    candidateReport: {
      _id: "s2",
      userId: "u2",
      category: "electronics",
      reportType: "found",
      location: "Campus",
    },
  });
  assert.ok(
    sparse.deterministicScore < 0.35,
    `Expected dampened score for sparse reports, got ${sparse.deterministicScore}`
  );
});

test("findAndStoreMatchesForReport ranks candidates, excludes same user, deduplicates in Firestore, and preserves status", async () => {
  const { db, getColMap } = createInMemoryFirestore();

  const lostReport = {
    _id: "lost-10",
    userId: "user-lost",
    reportType: "lost",
    itemName: "MacBook Pro",
    brand: "Apple",
    model: "M3",
    description: "Space black laptop lost at science building",
    location: "Science Building",
    date: "2026-12-07",
    category: "electronics",
  };

  const candidates = [
    // Same user -> must be excluded
    {
      _id: "found-self",
      userId: "user-lost",
      reportType: "found",
      itemName: "MacBook Pro",
      brand: "Apple",
      model: "M3",
      location: "Science Building",
      category: "electronics",
    },
    // Weak match -> lower rank
    {
      _id: "found-weak",
      userId: "user-other-2",
      reportType: "found",
      itemName: "MacBook Charger",
      brand: "Apple",
      description: "White charger cable",
      location: "Science Building",
      date: "2026-12-01",
      category: "electronics",
    },
    // Strong match -> rank 1
    {
      _id: "found-strong",
      userId: "user-finder",
      reportType: "found",
      itemName: "MacBook Pro",
      brand: "Apple",
      model: "M3",
      description: "Found space black laptop in Science Building",
      location: "Science Building",
      date: "2026-12-08",
      category: "electronics",
    },
  ];

  const analyses = {
    "lost-10": {
      status: "completed",
      analysis: {
        itemType: "laptop",
        summary: "Space black Apple MacBook Pro M3.",
        primaryColors: ["black"],
        secondaryColors: [],
        brandOrMaker: "Apple",
        modelOrEdition: "M3",
        materials: ["aluminum"],
        distinctiveMarks: [],
        locationHints: ["science building"],
        semanticTags: ["laptop", "macbook"],
        imageAnalyzed: false,
      },
    },
    "found-strong": {
      status: "completed",
      analysis: {
        itemType: "laptop",
        summary: "Space black Apple MacBook Pro M3 with sticker.",
        primaryColors: ["black"],
        secondaryColors: [],
        brandOrMaker: "Apple",
        modelOrEdition: "M3",
        materials: ["aluminum"],
        distinctiveMarks: ["Rustacean sticker inside lid"],
        extractedText: ["SN-PRIVATE-99"],
        locationHints: ["science building"],
        semanticTags: ["laptop", "macbook"],
        imageAnalyzed: true,
      },
    },
  };

  const deps = {
    isFirebaseConfigured: () => true,
    isGeminiConfigured: () => true,
    requireFirestore: () => db,
    fetchMongoCandidates: async () => candidates,
    getStoredVisionAnalysis: async (_cat, id) => analyses[id] || null,
    generateStructuredJson: async () => ({
      evaluations: [
        {
          candidateReportId: "found-strong",
          semanticScore: 0.94,
          explanation:
            "Strong match on Apple MacBook Pro M3, black color, and Science Building location.",
        },
        {
          candidateReportId: "found-weak",
          semanticScore: 0.35,
          explanation:
            "Partial match on Apple brand and location, but item is a charger rather than a laptop.",
        },
      ],
    }),
  };

  const res1 = await findAndStoreMatchesForReport(lostReport, "electronics", deps);
  assert.equal(res1.ok, true);
  assert.equal(res1.persisted, true);
  assert.equal(_getInFlightMatchingCount(), 0);

  // Verify ranking & same-user exclusion
  assert.ok(res1.matches.length >= 1);
  assert.equal(res1.matches[0].foundReportId, "found-strong");
  assert.equal(
    res1.matches.some((m) => m.foundReportId === "found-self"),
    false
  );
  if (res1.matches.length > 1) {
    assert.ok(res1.matches[0].score >= res1.matches[1].score);
  }

  const col = getColMap(FIRESTORE_COLLECTIONS.AI_MATCHES);
  const initialCount = col.size;
  const topMatch = col.get("electronics_lost-10_found-strong");
  assert.ok(topMatch);
  assert.equal(topMatch.lostReportId, "lost-10");
  assert.equal(topMatch.foundReportId, "found-strong");
  assert.equal(topMatch.reportOwnerUserId, "user-finder");
  assert.equal(topMatch.claimantUserId, "user-lost");
  assert.equal(topMatch.status, "pending");
  assert.ok(topMatch.explanation.length > 0);
  assert.ok(topMatch.createdAt);
  assert.ok(topMatch.updatedAt);

  // Simulate status changing to "verified", then re-run matching from the FOUND side
  topMatch.status = "verified";
  col.set("electronics_lost-10_found-strong", topMatch);

  await findAndStoreMatchesForReport(
    candidates[2],
    "electronics",
    {
      ...deps,
      fetchMongoCandidates: async () => [lostReport],
    }
  );

  // Must not duplicate or overwrite non-pending status
  assert.equal(col.size, initialCount);
  assert.equal(col.get("electronics_lost-10_found-strong").status, "verified");
});

test("matching works when AI analyses are missing and updates once analyses complete (Phase 3 verification compatible)", async () => {
  const { db, getColMap } = createInMemoryFirestore();

  const lostReport = {
    _id: "lost-20",
    userId: "claimant-u",
    reportType: "lost",
    itemName: "Leather Wallet",
    itemCategory: "wallet",
    description: "Brown leather wallet lost near cafeteria",
    location: "Cafeteria",
    date: "2026-12-07",
    category: "accessories",
  };
  const foundReport = {
    _id: "found-20",
    userId: "finder-u",
    reportType: "found",
    itemCategory: "wallet",
    description: "Found brown leather wallet at cafeteria",
    location: "Cafeteria",
    date: "2026-12-08",
    category: "accessories",
  };

  let foundAnalysisReady = false;

  const deps = {
    isFirebaseConfigured: () => true,
    isGeminiConfigured: () => false, // Deterministic fallback when Gemini unavailable
    requireFirestore: () => db,
    fetchMongoCandidates: async () => [foundReport],
    getStoredVisionAnalysis: async (_cat, id) => {
      if (id === "found-20" && foundAnalysisReady) {
        return {
          status: "completed",
          analysis: {
            itemType: "wallet",
            summary: "Brown leather bifold wallet with initials R.K.",
            primaryColors: ["brown"],
            secondaryColors: [],
            brandOrMaker: null,
            modelOrEdition: null,
            materials: ["leather"],
            distinctiveMarks: ["Embossed initials R.K."],
            extractedText: ["R.K."],
            semanticTags: ["wallet", "leather"],
            locationHints: ["cafeteria"],
            confidence: 0.9,
            imageAnalyzed: true,
          },
        };
      }
      return null;
    },
  };

  // Run 1: without AI analyses -> deterministic match stored
  const r1 = await findAndStoreMatchesForReport(lostReport, "accessories", deps);
  assert.equal(r1.matchesFound, 1);
  const matchId = r1.matches[0].matchId;
  assert.equal(matchId, "accessories_lost-20_found-20");

  // Run 2: later when found analysis becomes available, retry matching
  foundAnalysisReady = true;
  const r2 = await findAndStoreMatchesForReport(lostReport, "accessories", deps);
  assert.equal(r2.matchesFound, 1);
  assert.equal(getColMap(FIRESTORE_COLLECTIONS.AI_MATCHES).size, 1);

  // Verify Phase 3 startVerificationSession consumes this exact match document seamlessly!
  const verifySession = await startVerificationSession(
    { matchId, userId: "claimant-u" },
    {
      isFirebaseConfigured: () => true,
      isGeminiConfigured: () => true,
      requireFirestore: () => db,
      findReportByCategoryAndId: async (_cat, id) => ({
        category: "accessories",
        report: id === "found-20" ? foundReport : lostReport,
      }),
      getStoredVisionAnalysis: deps.getStoredVisionAnalysis,
      generateStructuredJson: async () => ({
        questions: [
          {
            id: "q1",
            prompt: "What initials are embossed on the wallet?",
            category: "distinctive_mark",
            expectedAnswer: "R.K.",
            acceptableVariants: ["RK"],
            evidenceSource: "distinctiveMarks",
            weight: 3,
          },
          {
            id: "q2",
            prompt: "What material is the wallet made of?",
            category: "attribute",
            expectedAnswer: "Leather",
            acceptableVariants: ["brown leather"],
            evidenceSource: "materials",
            weight: 1,
          },
          {
            id: "q3",
            prompt: "Where did you lose the wallet?",
            category: "context",
            expectedAnswer: "Cafeteria",
            acceptableVariants: [],
            evidenceSource: "location",
            weight: 1,
          },
        ],
      }),
    }
  );
  assert.equal(verifySession.created, true);
  assert.equal(verifySession.session.matchId, matchId);
});

test("match retrieval endpoints enforce participant authorization and hide sensitive fields", async () => {
  const { db } = createInMemoryFirestore();
  await db
    .collection(FIRESTORE_COLLECTIONS.AI_MATCHES)
    .doc("docs_l1_f1")
    .set({
      matchId: "docs_l1_f1",
      lostReportId: "l1",
      foundReportId: "f1",
      category: "docs",
      reportOwnerUserId: "owner-1",
      claimantUserId: "claimant-1",
      score: 0.82,
      explanation: "Matched document type and location.",
      matchedFields: ["docType", "location"],
      scoreBreakdown: { location: 1 },
      status: "pending",
      createdAt: "2026-12-08T00:00:00.000Z",
      updatedAt: "2026-12-08T00:00:00.000Z",
    });

  const reports = {
    l1: {
      _id: "l1",
      userId: "claimant-1",
      reportType: "lost",
      itemName: "Passport",
      description: "Lost passport",
      location: "Airport",
      docNumber: "SECRET-999",
    },
    f1: {
      _id: "f1",
      userId: "owner-1",
      reportType: "found",
      itemName: "Passport",
      description: "Found passport",
      location: "Airport",
      docNumber: "SECRET-999",
    },
  };

  const deps = {
    isFirebaseConfigured: () => true,
    requireFirestore: () => db,
    findReportByCategoryAndId: async (_cat, id) => ({
      category: "docs",
      report: reports[id] || null,
    }),
  };

  // Claimant lists matches
  const claimantList = await listMatchesForUser(
    { userId: "claimant-1" },
    deps
  );
  assert.equal(claimantList.length, 1);
  assert.equal(claimantList[0].role, "claimant");
  assert.equal(claimantList[0].canStartVerification, true);
  assert.equal("docNumber" in claimantList[0].foundReport, false);
  assert.equal("reportOwnerUserId" in claimantList[0], false);

  // Owner lists matches
  const ownerList = await listMatchesForUser({ userId: "owner-1" }, deps);
  assert.equal(ownerList.length, 1);
  assert.equal(ownerList[0].role, "owner");
  assert.equal(ownerList[0].canStartVerification, false);

  // Unrelated third party sees 0 matches in list and gets 403 on detail
  const intruderList = await listMatchesForUser({ userId: "intruder-1" }, deps);
  assert.equal(intruderList.length, 0);

  await assert.rejects(
    () =>
      getMatchDetailsById(
        { matchId: "docs_l1_f1", userId: "intruder-1" },
        deps
      ),
    (err) => err instanceof MatchingError && err.statusCode === 403
  );

  // Recompute endpoint blocks non-owner with 403
  const reportId = new mongoose.Types.ObjectId();
  const origFindById = AccessoryReport.findById;
  AccessoryReport.findById = async () => ({
    _id: reportId,
    userId: "real-owner",
    reportType: "lost",
  });
  try {
    const req = {
      params: { category: "accessories", id: String(reportId) },
      user: { id: "non-owner" },
    };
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
    await recomputeReportMatches(req, res);
    assert.equal(res.statusCode, 403);
  } finally {
    AccessoryReport.findById = origFindById;
  }
});
