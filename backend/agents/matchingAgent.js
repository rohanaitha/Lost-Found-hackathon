import { Type } from "@google/genai";
import {
  generateStructuredJson,
  getGeminiModelName,
  isGeminiConfigured,
} from "../services/aiService.js";
import {
  getAnalysisDocId,
  getStoredVisionAnalysis,
  normalizeReportInput,
} from "./visionIntelligenceAgent.js";
import { isFirebaseConfigured } from "../config/firebase.js";
import {
  FIRESTORE_COLLECTIONS,
  requireFirestore,
} from "../config/firestore.js";
import {
  findReportByCategoryAndId,
  isValidObjectId,
  resolveCategoryModel,
} from "../utils/reportRegistry.js";
import { notifyAiMatchAvailable } from "../services/notificationService.js";

const DEFAULT_CANDIDATE_LIMIT = 50;
const DEFAULT_GEMINI_RERANK_LIMIT = 8;
const DEFAULT_MIN_SCORE = 0.3;

const inFlightMatching = new Map();

export class MatchingError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = "MatchingError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export function getCandidateLimit() {
  const n = Number(process.env.MATCHING_CANDIDATE_LIMIT || DEFAULT_CANDIDATE_LIMIT);
  if (!Number.isFinite(n)) return DEFAULT_CANDIDATE_LIMIT;
  return Math.max(5, Math.min(100, Math.floor(n)));
}

export function getMinMatchScore() {
  const n = Number(process.env.MATCHING_MIN_SCORE || DEFAULT_MIN_SCORE);
  if (!Number.isFinite(n)) return DEFAULT_MIN_SCORE;
  return Math.max(0.1, Math.min(0.95, n));
}

/**
 * Deterministic match document ID: always orders lostReportId before
 * foundReportId so lost->found and found->lost produce the same doc ID.
 */
export function getMatchDocId(category, lostReportId, foundReportId) {
  return `${String(category).trim().toLowerCase()}_${String(lostReportId).trim()}_${String(foundReportId).trim()}`;
}

function normStr(val) {
  if (val === null || val === undefined) return "";
  return String(val)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(val) {
  const s = normStr(val);
  if (!s) return [];
  return s.split(" ").filter((t) => t.length > 1);
}

function jaccardTokens(aList, bList) {
  const a = new Set(aList.flatMap((x) => tokenize(x)));
  const b = new Set(bList.flatMap((x) => tokenize(x)));
  if (a.size === 0 || b.size === 0) return null;

  let intersection = 0;
  for (const tok of a) {
    if (b.has(tok)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function compareStringPair(a, b) {
  const na = normStr(a);
  const nb = normStr(b);
  if (!na || !nb) return null;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.8;
  return jaccardTokens([na], [nb]);
}

function compareDateProximity(dateA, dateB) {
  if (!dateA || !dateB) return null;
  const ta = Date.parse(String(dateA));
  const tb = Date.parse(String(dateB));
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;

  const diffDays = Math.abs(ta - tb) / (1000 * 60 * 60 * 24);
  if (diffDays <= 1) return 1;
  if (diffDays <= 3) return 0.8;
  if (diffDays <= 7) return 0.55;
  if (diffDays <= 30) return 0.25;
  return 0.05;
}

/**
 * Computes an evidence-based deterministic similarity score between two
 * opposite-type reports in the same category. Missing fields return null and
 * never inflate the score; zero invented image similarity scores.
 */
export function scoreCandidatePair({
  sourceReport,
  candidateReport,
  sourceAnalysis = null,
  candidateAnalysis = null,
}) {
  const src = normalizeReportInput(sourceReport, sourceReport.category);
  const cand = normalizeReportInput(candidateReport, candidateReport.category);

  const srcAi =
    sourceAnalysis?.status === "completed" ? sourceAnalysis.analysis : null;
  const candAi =
    candidateAnalysis?.status === "completed" ? candidateAnalysis.analysis : null;

  const matchedFields = [];
  const breakdown = {
    itemIdentity: null,
    description: null,
    colors: null,
    brandAndModel: null,
    materials: null,
    distinctiveAttributes: null,
    location: null,
    date: null,
  };

  // 1. Item identity (title + AI itemType + semanticTags)
  const itemIdentityScore = jaccardTokens(
    [src.title, srcAi?.itemType || "", ...(srcAi?.semanticTags || [])],
    [cand.title, candAi?.itemType || "", ...(candAi?.semanticTags || [])]
  );
  if (itemIdentityScore !== null) {
    breakdown.itemIdentity = Number(itemIdentityScore.toFixed(3));
    if (itemIdentityScore >= 0.25) matchedFields.push("itemType");
  }

  // 2. Description & AI summary
  const descScore = jaccardTokens(
    [src.description, srcAi?.summary || ""],
    [cand.description, candAi?.summary || ""]
  );
  if (descScore !== null) {
    breakdown.description = Number(descScore.toFixed(3));
    if (descScore >= 0.2) matchedFields.push("description");
  }

  // 3. Colors (MongoDB color + AI primary/secondary colors)
  const srcColors = [
    src.attributes.color || "",
    ...(srcAi?.primaryColors || []),
    ...(srcAi?.secondaryColors || []),
  ];
  const candColors = [
    cand.attributes.color || "",
    ...(candAi?.primaryColors || []),
    ...(candAi?.secondaryColors || []),
  ];
  const colorScore = jaccardTokens(srcColors, candColors);
  if (colorScore !== null) {
    breakdown.colors = Number(colorScore.toFixed(3));
    if (colorScore > 0) matchedFields.push("color");
  }

  // 4. Brand & model
  const brandScore = compareStringPair(
    src.attributes.brand || srcAi?.brandOrMaker,
    cand.attributes.brand || candAi?.brandOrMaker
  );
  const modelScore = compareStringPair(
    src.attributes.model || srcAi?.modelOrEdition,
    cand.attributes.model || candAi?.modelOrEdition
  );
  const bmParts = [brandScore, modelScore].filter((v) => v !== null);
  if (bmParts.length > 0) {
    const avgBm = bmParts.reduce((s, v) => s + v, 0) / bmParts.length;
    breakdown.brandAndModel = Number(avgBm.toFixed(3));
    if (brandScore >= 0.5) matchedFields.push("brand");
    if (modelScore >= 0.5) matchedFields.push("model");
  }

  // 5. Materials
  const materialScore = jaccardTokens(
    [src.attributes.material || "", ...(srcAi?.materials || [])],
    [cand.attributes.material || "", ...(candAi?.materials || [])]
  );
  if (materialScore !== null) {
    breakdown.materials = Number(materialScore.toFixed(3));
    if (materialScore > 0) matchedFields.push("material");
  }

  // 6. Category-specific & visual attributes (safe public-level check)
  const attrPairs = [
    ["size", src.attributes.size, cand.attributes.size],
    ["pattern", src.attributes.pattern, cand.attributes.pattern],
    ["gender", src.attributes.gender, cand.attributes.gender],
    ["docType", src.attributes.docType, cand.attributes.docType],
    [
      "issuingAuthority",
      src.attributes.issuingAuthority,
      cand.attributes.issuingAuthority,
    ],
    ["category", src.attributes.itemCategory, cand.attributes.itemCategory],
  ];
  const attrScores = [];
  for (const [label, aVal, bVal] of attrPairs) {
    const s = compareStringPair(aVal, bVal);
    if (s !== null) {
      attrScores.push(s);
      if (s >= 0.8) matchedFields.push(label);
    }
  }

  // Compare distinctive visual marks ONLY when both sides have real AI marks
  // (without revealing raw marks in public matchedFields/explanation)
  const srcMarks = srcAi?.distinctiveMarks || [];
  const candMarks = candAi?.distinctiveMarks || [];
  const marksScore = jaccardTokens(srcMarks, candMarks);
  if (marksScore !== null) {
    attrScores.push(marksScore);
    if (marksScore >= 0.25) matchedFields.push("distinctiveFeatures");
  }

  // Private exact identifiers (docNumber, uniqueId, identifier) contribute
  // internally to score if both provided, without exposing values in explanation
  for (const privKey of ["docNumber", "uniqueId", "identifier"]) {
    const s = compareStringPair(
      src.attributes[privKey],
      cand.attributes[privKey]
    );
    if (s !== null) {
      attrScores.push(s);
      if (s === 1) matchedFields.push("referenceMatch");
    }
  }

  if (attrScores.length > 0) {
    const avgAttr = attrScores.reduce((s, v) => s + v, 0) / attrScores.length;
    breakdown.distinctiveAttributes = Number(avgAttr.toFixed(3));
  }

  // 7. Location (MongoDB location + AI locationHints)
  const locScore = jaccardTokens(
    [src.location, ...(srcAi?.locationHints || [])],
    [cand.location, ...(candAi?.locationHints || [])]
  );
  if (locScore !== null) {
    breakdown.location = Number(locScore.toFixed(3));
    if (locScore >= 0.3) matchedFields.push("location");
  }

  // 8. Date proximity
  const dateScore = compareDateProximity(src.date, cand.date);
  if (dateScore !== null) {
    breakdown.date = Number(dateScore.toFixed(3));
    if (dateScore >= 0.55) matchedFields.push("date");
  }

  const WEIGHTS = {
    itemIdentity: 0.24,
    description: 0.18,
    colors: 0.14,
    brandAndModel: 0.16,
    materials: 0.06,
    distinctiveAttributes: 0.1,
    location: 0.08,
    date: 0.04,
  };

  // Missing dimensions count against full confidence: divide by total max
  // weight of core dimensions OR apply a coverage dampening factor so sparse
  // reports cannot achieve an artificial 1.0 score.
  let availableWeight = 0;
  let weightedScoreSum = 0;
  let positiveSignals = 0;

  for (const [key, weight] of Object.entries(WEIGHTS)) {
    const val = breakdown[key];
    if (val !== null) {
      availableWeight += weight;
      weightedScoreSum += val * weight;
      if (val >= 0.25) positiveSignals++;
    }
  }

  const rawNormalized =
    availableWeight > 0 ? weightedScoreSum / availableWeight : 0;
  // Coverage factor dampens matches when very few fields were comparable
  const coverageFactor = Math.min(1, availableWeight / 0.55);
  const deterministicScore =
    positiveSignals === 0
      ? 0
      : Number((rawNormalized * coverageFactor).toFixed(3));

  const uniqueMatched = [...new Set(matchedFields)];

  return {
    deterministicScore,
    matchedFields: uniqueMatched,
    breakdown,
    availableWeight: Number(availableWeight.toFixed(3)),
    positiveSignals,
    bothAnalysesAvailable: Boolean(srcAi && candAi),
    bothImagesAnalyzed: Boolean(srcAi?.imageAnalyzed && candAi?.imageAnalyzed),
  };
}

function buildDeterministicExplanation({
  matchedFields,
  breakdown,
  bothAnalysesAvailable,
  bothImagesAnalyzed,
}) {
  if (matchedFields.length === 0) {
    return "Low attribute overlap; insufficient shared evidence.";
  }

  const parts = [];
  if (matchedFields.includes("itemType")) {
    parts.push("matching item type/title");
  }
  if (matchedFields.includes("brand") || matchedFields.includes("model")) {
    parts.push("matching brand/model");
  }
  if (matchedFields.includes("color")) {
    parts.push("consistent color");
  }
  if (matchedFields.includes("material")) {
    parts.push("matching material");
  }
  if (matchedFields.includes("location")) {
    parts.push("matching location");
  }
  if (matchedFields.includes("date")) {
    parts.push("close report dates");
  }
  if (matchedFields.includes("description")) {
    parts.push("similar description details");
  }
  if (
    matchedFields.includes("distinctiveFeatures") ||
    matchedFields.includes("referenceMatch")
  ) {
    parts.push("matching item-specific attributes");
  }

  const evidenceSummary =
    parts.length > 0 ? parts.join(", ") : matchedFields.join(", ");
  const analysisNote = bothImagesAnalyzed
    ? "Visual and text analyses compared."
    : bothAnalysesAvailable
    ? "AI text/attribute analyses compared."
    : "Evaluated with available report metadata (some AI analyses unavailable).";

  return `Potential match based on ${evidenceSummary} (location score: ${
    breakdown.location ?? "n/a"
  }). ${analysisNote}`;
}

const RERANK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    evaluations: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          candidateReportId: { type: Type.STRING },
          semanticScore: { type: Type.NUMBER },
          explanation: { type: Type.STRING },
        },
        required: ["candidateReportId", "semanticScore", "explanation"],
      },
    },
  },
  required: ["evaluations"],
};

async function rerankTopCandidatesWithGemini({
  sourceReport,
  sourceAnalysis,
  scoredCandidates,
  runGeminiJson,
}) {
  if (scoredCandidates.length === 0) return new Map();

  const src = normalizeReportInput(sourceReport, sourceReport.category);
  const srcAi =
    sourceAnalysis?.status === "completed" ? sourceAnalysis.analysis : null;

  const promptPayload = {
    source: {
      category: src.category,
      reportType: src.reportType,
      title: src.title,
      description: src.description,
      location: src.location,
      date: src.date,
      aiSummary: srcAi?.summary || null,
      primaryColors: srcAi?.primaryColors || [],
      brandOrMaker: srcAi?.brandOrMaker || src.attributes.brand || null,
      modelOrEdition: srcAi?.modelOrEdition || src.attributes.model || null,
      materials: srcAi?.materials || [],
      imageAnalyzed: Boolean(srcAi?.imageAnalyzed),
    },
    candidates: scoredCandidates.map((entry) => {
      const c = normalizeReportInput(entry.candidate, entry.candidate.category);
      const cAi =
        entry.candidateAnalysis?.status === "completed"
          ? entry.candidateAnalysis.analysis
          : null;
      return {
        candidateReportId: c.reportId,
        title: c.title,
        description: c.description,
        location: c.location,
        date: c.date,
        aiSummary: cAi?.summary || null,
        primaryColors: cAi?.primaryColors || [],
        brandOrMaker: cAi?.brandOrMaker || c.attributes.brand || null,
        modelOrEdition: cAi?.modelOrEdition || c.attributes.model || null,
        materials: cAi?.materials || [],
        imageAnalyzed: Boolean(cAi?.imageAnalyzed),
        deterministicScore: entry.scoreResult.deterministicScore,
        matchedFields: entry.scoreResult.matchedFields,
      };
    }),
  };

  const prompt = [
    "You are a Lost & Found Matching Agent.",
    "Evaluate each candidate against the source report and return a semanticScore (0 to 1) and a concise 1-2 sentence evidence-based explanation.",
    "CRITICAL RULES:",
    "- Base your score strictly on provided attributes, descriptions, locations, and dates.",
    "- If information is missing or images were not analyzed, DO NOT assume a match or invent visual similarity.",
    "- NEVER include private verification details (lock codes, full ID numbers, hidden markings) in the explanation.",
    `Matching Payload:\n${JSON.stringify(promptPayload, null, 2)}`,
  ].join("\n\n");

  const raw = await runGeminiJson({
    parts: [{ text: prompt }],
    responseSchema: RERANK_SCHEMA,
    model: getGeminiModelName(),
  });

  const out = new Map();
  if (!raw || !Array.isArray(raw.evaluations)) {
    return out;
  }

  for (const item of raw.evaluations) {
    const id = String(item?.candidateReportId || "").trim();
    const score = Number(item?.semanticScore);
    const explanation = String(item?.explanation || "").trim().slice(0, 350);
    if (!id || !Number.isFinite(score) || !explanation) continue;
    out.set(id, {
      semanticScore: Math.max(0, Math.min(1, Number(score.toFixed(3)))),
      explanation,
    });
  }

  return out;
}

/**
 * Queries MongoDB for opposite-type, same-category candidates excluding the
 * source report's user. Bounded by limit so Gemini is never run database-wide.
 */
export async function fetchMongoCandidates(
  sourceReport,
  category,
  limit = getCandidateLimit()
) {
  const { key: resolvedCategory, model } = resolveCategoryModel(category);
  if (!model) {
    throw new MatchingError("INVALID_CATEGORY", "Invalid report category", 400);
  }

  const oppositeType =
    String(sourceReport.reportType).toLowerCase() === "lost"
      ? "found"
      : "lost";

  const queryFilter = {
    reportType: oppositeType,
    ...(sourceReport.userId ? { userId: { $ne: sourceReport.userId } } : {}),
  };

  const docs = await model
    .find(queryFilter)
    .sort({ createdAt: -1 })
    .limit(limit);

  // Defensive JS-level filter in case mock or legacy records lack ObjectId equality
  return docs
    .map((d) => {
      const plain = d?._doc ? { ...d._doc } : { ...d };
      return { ...plain, category: resolvedCategory };
    })
    .filter((plain) => String(plain.userId) !== String(sourceReport.userId));
}

async function persistMatchRecord(db, matchPayload) {
  const docRef = db
    .collection(FIRESTORE_COLLECTIONS.AI_MATCHES)
    .doc(matchPayload.matchId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;

    // Preserve active/terminal workflow status if already set
    const preservedStatus =
      existing?.status && existing.status !== "pending"
        ? existing.status
        : matchPayload.status;

    const finalDoc = {
      ...matchPayload,
      status: preservedStatus,
      createdAt: existing?.createdAt || matchPayload.createdAt,
      updatedAt: matchPayload.updatedAt,
    };

    tx.set(docRef, finalDoc, { merge: true });
    return finalDoc;
  });
}

/**
 * Runs matching for a given report against bounded MongoDB candidates,
 * incorporates stored Gemini vision analyses, ranks candidates, and persists
 * deduplicated match records in Firestore `ai_matches`.
 */
export async function findAndStoreMatchesForReport(
  report,
  category,
  deps = {}
) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const checkGemini = deps.isGeminiConfigured || isGeminiConfigured;
  const getDb = deps.requireFirestore || requireFirestore;
  const fetchCandidatesFn = deps.fetchMongoCandidates || fetchMongoCandidates;
  const getAnalysis = deps.getStoredVisionAnalysis || getStoredVisionAnalysis;
  const runGeminiJson = deps.generateStructuredJson || generateStructuredJson;
  const minScore =
    typeof deps.minScore === "number" ? deps.minScore : getMinMatchScore();

  const normalizedSource = normalizeReportInput(report, category);
  if (!normalizedSource.reportId || !normalizedSource.category) {
    throw new MatchingError(
      "INVALID_REPORT",
      "reportId and category are required for matching",
      400
    );
  }

  const flightKey = getAnalysisDocId(
    normalizedSource.category,
    normalizedSource.reportId
  );
  if (inFlightMatching.has(flightKey)) {
    return inFlightMatching.get(flightKey);
  }

  const promise = (async () => {
    const sourcePlain = report?._doc ? { ...report._doc } : { ...report };
    sourcePlain.category = normalizedSource.category;

    const candidates = await fetchCandidatesFn(
      sourcePlain,
      normalizedSource.category,
      getCandidateLimit()
    );

    if (!candidates || candidates.length === 0) {
      return {
        ok: true,
        sourceReportId: normalizedSource.reportId,
        category: normalizedSource.category,
        candidatesScanned: 0,
        matchesFound: 0,
        matches: [],
      };
    }

    const sourceAnalysis = await getAnalysis(
      normalizedSource.category,
      normalizedSource.reportId
    );

    const candidateAnalyses = await Promise.all(
      candidates.map((c) =>
        getAnalysis(normalizedSource.category, String(c._id)).catch(() => null)
      )
    );

    const scored = [];
    for (let i = 0; i < candidates.length; i++) {
      const candidate = candidates[i];
      if (String(candidate.userId) === normalizedSource.userId) continue;
      if (
        String(candidate.reportType).toLowerCase() ===
        normalizedSource.reportType
      ) {
        continue;
      }

      const candidateAnalysis = candidateAnalyses[i];
      const scoreResult = scoreCandidatePair({
        sourceReport: sourcePlain,
        candidateReport: candidate,
        sourceAnalysis,
        candidateAnalysis,
      });

      scored.push({
        candidate,
        candidateAnalysis,
        scoreResult,
      });
    }

    scored.sort(
      (a, b) =>
        b.scoreResult.deterministicScore - a.scoreResult.deterministicScore
    );

    const topForGemini = scored
      .filter((s) => s.scoreResult.positiveSignals > 0)
      .slice(0, DEFAULT_GEMINI_RERANK_LIMIT);

    let geminiRerankMap = new Map();
    if (checkGemini() && topForGemini.length > 0) {
      try {
        geminiRerankMap = await rerankTopCandidatesWithGemini({
          sourceReport: sourcePlain,
          sourceAnalysis,
          scoredCandidates: topForGemini,
          runGeminiJson,
        });
      } catch (err) {
        console.warn(
          `Matching Agent Gemini rerank failed for ${flightKey}, using deterministic scores:`,
          err.message
        );
      }
    }

    const nowIso = new Date().toISOString();
    const rankedMatches = [];

    for (const entry of scored) {
      const candId = String(entry.candidate._id);
      const detScore = entry.scoreResult.deterministicScore;
      const aiEval = geminiRerankMap.get(candId);

      // Blend deterministic grounding with Gemini semantic score only when Gemini
      // evaluated this candidate and deterministic signals exist.
      const finalScore =
        aiEval && entry.scoreResult.positiveSignals > 0
          ? Number((0.6 * detScore + 0.4 * aiEval.semanticScore).toFixed(3))
          : detScore;

      if (finalScore < minScore || entry.scoreResult.positiveSignals === 0) {
        continue;
      }

      const isSourceLost = normalizedSource.reportType === "lost";
      const lostReportId = isSourceLost
        ? normalizedSource.reportId
        : candId;
      const foundReportId = isSourceLost
        ? candId
        : normalizedSource.reportId;

      const claimantUserId = isSourceLost
        ? normalizedSource.userId
        : String(entry.candidate.userId);
      const reportOwnerUserId = isSourceLost
        ? String(entry.candidate.userId)
        : normalizedSource.userId;

      if (!claimantUserId || !reportOwnerUserId || claimantUserId === reportOwnerUserId) {
        continue;
      }

      const matchId = getMatchDocId(
        normalizedSource.category,
        lostReportId,
        foundReportId
      );

      const explanation =
        aiEval?.explanation ||
        buildDeterministicExplanation(entry.scoreResult);

      rankedMatches.push({
        matchId,
        lostReportId,
        foundReportId,
        category: normalizedSource.category,
        reportOwnerUserId,
        claimantUserId,
        score: finalScore,
        explanation,
        matchedFields: entry.scoreResult.matchedFields,
        scoreBreakdown: entry.scoreResult.breakdown,
        scoringMode: aiEval ? "hybrid_gemini" : "deterministic",
        status: "pending",
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }

    rankedMatches.sort((a, b) => b.score - a.score);

    let persistedMatches = rankedMatches;
    let persisted = false;

    if (checkFirebase() && rankedMatches.length > 0) {
      const db = getDb();
      persistedMatches = await Promise.all(
        rankedMatches.map((m) => persistMatchRecord(db, m))
      );
      persisted = true;

      if (!deps.skipNotifications) {
        const notifyFn = deps.notifyAiMatchAvailable || notifyAiMatchAvailable;
        await Promise.allSettled(persistedMatches.map((m) => notifyFn(m)));
      }
    }

    return {
      ok: true,
      sourceReportId: normalizedSource.reportId,
      category: normalizedSource.category,
      candidatesScanned: scored.length,
      matchesFound: persistedMatches.length,
      persisted,
      matches: persistedMatches,
    };
  })().finally(() => {
    inFlightMatching.delete(flightKey);
  });

  inFlightMatching.set(flightKey, promise);
  return promise;
}

/**
 * Triggers matching asynchronously so report creation and vision analysis stay fast.
 */
export function triggerMatchingForReportAsync(report, category) {
  const normalized = normalizeReportInput(report, category);
  if (!normalized.reportId || !normalized.category) return;

  const flightKey = getAnalysisDocId(normalized.category, normalized.reportId);
  if (inFlightMatching.has(flightKey)) return;

  setImmediate(async () => {
    try {
      const res = await findAndStoreMatchesForReport(report, category);
      console.log(
        `AI matching completed for ${flightKey}: ${res.matchesFound} match(es) from ${res.candidatesScanned} candidate(s)`
      );
    } catch (err) {
      console.error(`Async matching failed for ${flightKey}:`, err.message);
    }
  });
}

function sanitizePublicReportSummary(report, category) {
  if (!report) return null;
  const norm = normalizeReportInput(report, category);
  return {
    reportId: norm.reportId,
    category: norm.category,
    reportType: norm.reportType,
    title: norm.title,
    description: norm.description,
    location: norm.location,
    date: norm.date,
    imageUrl: norm.imageUrl,
  };
}

/**
 * Strips any internal or verification-sensitive data before sending match records
 * to authenticated participants.
 */
export function sanitizeMatchForViewer(match, userId, summaries = {}) {
  if (!match || typeof match !== "object") return null;
  const caller = String(userId);
  const role =
    caller === String(match.claimantUserId)
      ? "claimant"
      : caller === String(match.reportOwnerUserId)
      ? "owner"
      : "none";

  return {
    matchId: match.matchId,
    lostReportId: match.lostReportId,
    foundReportId: match.foundReportId,
    category: match.category,
    score: match.score,
    explanation: match.explanation,
    matchedFields: Array.isArray(match.matchedFields) ? match.matchedFields : [],
    scoreBreakdown: match.scoreBreakdown || null,
    status: match.status,
    role,
    canStartVerification: role === "claimant" && match.status === "pending",
    lostReport: summaries.lostReport || null,
    foundReport: summaries.foundReport || null,
    createdAt: match.createdAt,
    updatedAt: match.updatedAt,
  };
}

/**
 * GET /ai/matches
 * Lists all matches where the authenticated user is either the claimant or
 * found-report owner, sorted by score desc.
 */
export async function listMatchesForUser(
  { userId, role = null, category = null, status = null },
  deps = {}
) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const getDb = deps.requireFirestore || requireFirestore;
  const findReport = deps.findReportByCategoryAndId || findReportByCategoryAndId;

  if (!userId) {
    throw new MatchingError("UNAUTHORIZED", "Unauthorized", 401);
  }
  if (!checkFirebase()) {
    throw new MatchingError(
      "FIRESTORE_NOT_CONFIGURED",
      "Firestore is not configured",
      503
    );
  }

  const db = getDb();
  const col = db.collection(FIRESTORE_COLLECTIONS.AI_MATCHES);
  const caller = String(userId);

  const queries = [];
  if (!role || role === "claimant") {
    queries.push(col.where("claimantUserId", "==", caller).get());
  }
  if (!role || role === "owner") {
    queries.push(col.where("reportOwnerUserId", "==", caller).get());
  }

  const snaps = await Promise.all(queries);
  const byId = new Map();
  for (const snap of snaps) {
    for (const doc of snap.docs) {
      byId.set(doc.id, { matchId: doc.id, ...doc.data() });
    }
  }

  let items = Array.from(byId.values());
  if (category) {
    const cat = String(category).trim().toLowerCase();
    items = items.filter((m) => String(m.category).toLowerCase() === cat);
  }
  if (status) {
    const st = String(status).trim().toLowerCase();
    items = items.filter((m) => String(m.status).toLowerCase() === st);
  }

  items.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return String(b.updatedAt).localeCompare(String(a.updatedAt));
  });

  const enriched = await Promise.all(
    items.map(async (m) => {
      const [{ report: lost }, { report: found }] = await Promise.all([
        findReport(m.category, m.lostReportId).catch(() => ({ report: null })),
        findReport(m.category, m.foundReportId).catch(() => ({ report: null })),
      ]);
      return sanitizeMatchForViewer(m, caller, {
        lostReport: sanitizePublicReportSummary(lost, m.category),
        foundReport: sanitizePublicReportSummary(found, m.category),
      });
    })
  );

  return enriched;
}

/**
 * GET /ai/matches/:matchId
 * Retrieves details for a single match, authorized strictly to claimant or owner.
 */
export async function getMatchDetailsById({ matchId, userId }, deps = {}) {
  const checkFirebase = deps.isFirebaseConfigured || isFirebaseConfigured;
  const getDb = deps.requireFirestore || requireFirestore;
  const findReport = deps.findReportByCategoryAndId || findReportByCategoryAndId;

  if (!userId) {
    throw new MatchingError("UNAUTHORIZED", "Unauthorized", 401);
  }
  if (!checkFirebase()) {
    throw new MatchingError(
      "FIRESTORE_NOT_CONFIGURED",
      "Firestore is not configured",
      503
    );
  }

  const cleanMatchId = String(matchId || "").trim();
  if (!cleanMatchId || cleanMatchId.includes("/") || cleanMatchId.length > 160) {
    throw new MatchingError("INVALID_MATCH_ID", "Invalid matchId", 400);
  }

  const db = getDb();
  const snap = await db
    .collection(FIRESTORE_COLLECTIONS.AI_MATCHES)
    .doc(cleanMatchId)
    .get();

  if (!snap.exists) {
    throw new MatchingError("MATCH_NOT_FOUND", "Match not found", 404);
  }

  const match = { matchId: snap.id, ...snap.data() };
  const caller = String(userId);

  if (
    caller !== String(match.claimantUserId) &&
    caller !== String(match.reportOwnerUserId)
  ) {
    throw new MatchingError(
      "FORBIDDEN",
      "You are not authorized to view this match",
      403
    );
  }

  const [{ report: lost }, { report: found }] = await Promise.all([
    findReport(match.category, match.lostReportId).catch(() => ({ report: null })),
    findReport(match.category, match.foundReportId).catch(() => ({ report: null })),
  ]);

  return sanitizeMatchForViewer(match, caller, {
    lostReport: sanitizePublicReportSummary(lost, match.category),
    foundReport: sanitizePublicReportSummary(found, match.category),
  });
}

export function _getInFlightMatchingCount() {
  return inFlightMatching.size;
}
