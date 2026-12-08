import crypto from "node:crypto";
import { Type } from "@google/genai";
import {
  AiServiceError,
  fetchImageAsInlineData,
  generateStructuredJson,
  getGeminiModelName,
  isGeminiConfigured,
} from "../services/aiService.js";
import { isFirebaseConfigured } from "../config/firebase.js";
import {
  FIRESTORE_COLLECTIONS,
  getCollectionRef,
  requireFirestore,
} from "../config/firestore.js";

const PROCESSING_LEASE_MS = 60_000;
const inFlightAnalyses = new Map();

const ALLOWED_CONDITIONS = new Set([
  "new",
  "good",
  "worn",
  "damaged",
  "unknown",
]);

const VISION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    itemType: { type: Type.STRING },
    summary: { type: Type.STRING },
    primaryColors: { type: Type.ARRAY, items: { type: Type.STRING } },
    secondaryColors: { type: Type.ARRAY, items: { type: Type.STRING } },
    brandOrMaker: { type: Type.STRING, nullable: true },
    modelOrEdition: { type: Type.STRING, nullable: true },
    materials: { type: Type.ARRAY, items: { type: Type.STRING } },
    distinctiveMarks: { type: Type.ARRAY, items: { type: Type.STRING } },
    condition: { type: Type.STRING },
    extractedText: { type: Type.ARRAY, items: { type: Type.STRING } },
    semanticTags: { type: Type.ARRAY, items: { type: Type.STRING } },
    locationHints: { type: Type.ARRAY, items: { type: Type.STRING } },
    confidence: { type: Type.NUMBER },
  },
  required: [
    "itemType",
    "summary",
    "primaryColors",
    "secondaryColors",
    "materials",
    "distinctiveMarks",
    "condition",
    "extractedText",
    "semanticTags",
    "locationHints",
    "confidence",
  ],
};

function cleanString(value, maxLen = 200) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}

function cleanStringArray(
  value,
  { lowercase = true, maxItems = 12, maxLen = 80 } = {}
) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    let item = entry.trim().slice(0, maxLen);
    if (lowercase) item = item.toLowerCase();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Validates and normalizes Gemini Vision/Semantic JSON output.
 * Throws AiServiceError if required fields are missing or invalid.
 */
export function validateVisionAnalysis(raw, { imageAnalyzed, analysisMode }) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AiServiceError(
      "INVALID_AI_SCHEMA",
      "Gemini analysis must be a JSON object",
      502
    );
  }

  const itemType = cleanString(raw.itemType, 100).toLowerCase();
  const summary = cleanString(raw.summary, 400);
  if (!itemType || !summary) {
    throw new AiServiceError(
      "INVALID_AI_SCHEMA",
      "Gemini analysis missing required itemType or summary",
      502
    );
  }

  const rawCondition = cleanString(raw.condition, 30).toLowerCase();
  const condition = ALLOWED_CONDITIONS.has(rawCondition)
    ? rawCondition
    : "unknown";

  const rawConfidence = Number(raw.confidence);
  if (!Number.isFinite(rawConfidence)) {
    throw new AiServiceError(
      "INVALID_AI_SCHEMA",
      "Gemini analysis confidence must be a finite number",
      502
    );
  }
  const confidence = Math.max(0, Math.min(1, Number(rawConfidence.toFixed(3))));

  const brandOrMaker = cleanString(raw.brandOrMaker, 100) || null;
  const modelOrEdition = cleanString(raw.modelOrEdition, 100) || null;

  return {
    itemType,
    summary,
    primaryColors: cleanStringArray(raw.primaryColors, { maxItems: 5 }),
    secondaryColors: cleanStringArray(raw.secondaryColors, { maxItems: 5 }),
    brandOrMaker,
    modelOrEdition,
    materials: cleanStringArray(raw.materials, { maxItems: 8 }),
    distinctiveMarks: cleanStringArray(raw.distinctiveMarks, {
      lowercase: false,
      maxItems: 10,
      maxLen: 120,
    }),
    condition,
    extractedText: imageAnalyzed
      ? cleanStringArray(raw.extractedText, {
          lowercase: false,
          maxItems: 10,
          maxLen: 120,
        })
      : [],
    semanticTags: cleanStringArray(raw.semanticTags, { maxItems: 12 }),
    locationHints: cleanStringArray(raw.locationHints, { maxItems: 8 }),
    confidence,
    imageAnalyzed: Boolean(imageAnalyzed),
    analysisMode,
  };
}

/**
 * Normalizes a report from any of the 5 MongoDB category collections.
 */
export function normalizeReportInput(report, category) {
  const doc = report?._doc ? { ...report._doc } : { ...report };
  const resolvedCategory = String(category || doc.category || "")
    .trim()
    .toLowerCase();

  const title =
    cleanString(doc.itemName, 160) ||
    cleanString(doc.otherItem, 160) ||
    cleanString(doc.itemCategory, 160) ||
    "";

  const attributes = {
    itemCategory: cleanString(doc.itemCategory),
    otherItem: cleanString(doc.otherItem),
    brand: cleanString(doc.brand),
    model: cleanString(doc.model),
    color: cleanString(doc.color),
    material: cleanString(doc.material),
    size: cleanString(doc.size),
    pattern: cleanString(doc.pattern),
    gender: cleanString(doc.gender),
    skins: cleanString(doc.skins),
    charge: cleanString(doc.charge),
    lock: cleanString(doc.lock),
    uniqueId: cleanString(doc.uniqueId),
    docType: cleanString(doc.finalDocType || doc.docType),
    issuingAuthority: cleanString(doc.finalAuthority || doc.issuingAuthority),
    nameOnDoc: cleanString(doc.nameOnDoc),
    docNumber: cleanString(doc.docNumber),
    identifier: cleanString(doc.identifier),
  };

  const nonEmptyAttributes = Object.fromEntries(
    Object.entries(attributes).filter(([, v]) => Boolean(v))
  );

  return {
    reportId: String(doc._id || doc.reportId || ""),
    category: resolvedCategory,
    reportType: cleanString(doc.reportType, 20).toLowerCase(),
    userId: doc.userId ? String(doc.userId) : "",
    profileId: doc.profileId ? String(doc.profileId) : "",
    title,
    description: cleanString(doc.description, 1000),
    location: cleanString(doc.location, 200),
    date: doc.date ? String(doc.date).slice(0, 40) : "",
    imageUrl: cleanString(doc.imageUrl || doc.image, 500),
    attributes: nonEmptyAttributes,
  };
}

function buildVisionPrompt(normalized, hasImage) {
  const metadata = {
    category: normalized.category,
    reportType: normalized.reportType,
    title: normalized.title,
    description: normalized.description,
    location: normalized.location,
    date: normalized.date,
    attributes: normalized.attributes,
  };

  return [
    "You are a Lost & Found Vision Intelligence Agent.",
    hasImage
      ? "Analyze the attached item photo together with the user report metadata."
      : "No photo was uploaded. Analyze only the user report metadata and description.",
    "Extract factual, structured characteristics to help match lost and found items.",
    "Rules:",
    "- Never invent visual details that are neither visible in the image nor stated in the metadata.",
    "- Never infer sensitive full ID numbers if not explicitly given; keep extractedText limited to visible labels/brands/short non-sensitive markings.",
    "- If no photo is attached, set extractedText to [] and rely only on stated details.",
    "- Normalize colors, materials, and semanticTags to lowercase single words or short phrases.",
    "- Return condition as one of: new, good, worn, damaged, unknown.",
    "- Return confidence between 0 and 1 reflecting how clear and specific the available evidence is.",
    `Report Metadata JSON:\n${JSON.stringify(metadata, null, 2)}`,
  ].join("\n\n");
}

export function getAnalysisDocId(category, reportId) {
  return `${String(category).trim().toLowerCase()}_${String(reportId).trim()}`;
}

/**
 * Atomically claims a Firestore processing lease for (category, reportId) so
 * concurrent requests do not trigger duplicate Gemini calls, while allowing
 * failed, skipped, or expired-lease entries (or explicit force=true) to retry.
 */
export async function claimAnalysisLease(
  docRef,
  baseMetadata,
  { force = false, nowMs = Date.now(), leaseMs = PROCESSING_LEASE_MS } = {}
) {
  const db = docRef.firestore;
  const nowIso = new Date(nowMs).toISOString();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    const existing = snap.exists ? snap.data() : null;

    if (existing) {
      if (existing.status === "completed" && !force) {
        return { action: "return_existing", record: existing };
      }

      if (
        existing.status === "processing" &&
        typeof existing.lockExpiresAt === "number" &&
        existing.lockExpiresAt > nowMs
      ) {
        return { action: "already_processing", record: existing };
      }
    }

    const lockToken = crypto.randomUUID();
    const attemptCount = (Number(existing?.attemptCount) || 0) + 1;

    tx.set(
      docRef,
      {
        ...baseMetadata,
        status: "processing",
        lockToken,
        lockExpiresAt: nowMs + leaseMs,
        attemptCount,
        error: null,
        updatedAt: nowIso,
      },
      { merge: true }
    );

    return { action: "run", lockToken, attemptCount };
  });
}

async function finalizeLeaseRecord(docRef, lockToken, payload) {
  const db = docRef.firestore;
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(docRef);
    if (snap.exists) {
      const existing = snap.data();
      if (existing.lockToken && existing.lockToken !== lockToken) {
        // Lease was superseded after expiry; do not clobber newer attempt.
        return;
      }
    }
    tx.set(
      docRef,
      {
        ...payload,
        lockToken: null,
        lockExpiresAt: null,
      },
      { merge: true }
    );
  });
}

async function saveAnalysisRecord(docId, payload) {
  if (!isFirebaseConfigured()) {
    return { stored: false, reason: "Firestore not configured" };
  }

  const col = getCollectionRef(FIRESTORE_COLLECTIONS.AI_ANALYSES);
  await col.doc(docId).set(
    {
      ...payload,
      lockToken: null,
      lockExpiresAt: null,
    },
    { merge: true }
  );
  return { stored: true };
}

/**
 * Reads an existing AI analysis record from Firestore.
 */
export async function getStoredVisionAnalysis(category, reportId) {
  if (!isFirebaseConfigured()) {
    return null;
  }
  const docId = getAnalysisDocId(category, reportId);
  const snap = await getCollectionRef(FIRESTORE_COLLECTIONS.AI_ANALYSES)
    .doc(docId)
    .get();

  if (!snap.exists) return null;
  return { id: snap.id, ...snap.data() };
}

async function executeVisionAnalysis(report, category, options = {}) {
  const normalized = normalizeReportInput(report, category);
  if (!normalized.reportId || !normalized.category) {
    throw new AiServiceError(
      "INVALID_REPORT",
      "reportId and category are required for AI analysis",
      400
    );
  }

  const docId = getAnalysisDocId(normalized.category, normalized.reportId);
  const model = getGeminiModelName();
  const hasImage = Boolean(normalized.imageUrl);
  const nowIso = new Date().toISOString();
  const force = Boolean(options.force);

  const baseMetadata = {
    reportId: normalized.reportId,
    category: normalized.category,
    reportType: normalized.reportType,
    userId: normalized.userId,
    profileId: normalized.profileId,
    model,
    hasImage,
  };

  // Check Gemini configuration BEFORE claiming a long processing lock
  if (!isGeminiConfigured()) {
    const skippedPayload = {
      ...baseMetadata,
      status: "skipped",
      imageAnalyzed: false,
      analysisMode: null,
      analysis: null,
      error: "Gemini API key is not configured",
      analyzedAt: nowIso,
      updatedAt: nowIso,
    };

    try {
      await saveAnalysisRecord(docId, skippedPayload);
    } catch (storeErr) {
      console.error("Failed to store skipped AI analysis:", storeErr.message);
    }

    return { ok: false, docId, ...skippedPayload };
  }

  let docRef = null;
  let lockToken = null;
  let attemptCount = 1;

  if (isFirebaseConfigured()) {
    try {
      const db = requireFirestore();
      docRef = db.collection(FIRESTORE_COLLECTIONS.AI_ANALYSES).doc(docId);
      const lease = await claimAnalysisLease(docRef, baseMetadata, { force });

      if (lease.action === "return_existing") {
        return {
          ok: true,
          docId,
          persisted: true,
          idempotentHit: true,
          ...lease.record,
        };
      }

      if (lease.action === "already_processing") {
        return {
          ok: false,
          docId,
          persisted: true,
          inProgress: true,
          ...lease.record,
        };
      }

      lockToken = lease.lockToken;
      attemptCount = lease.attemptCount;
    } catch (leaseErr) {
      console.error("Failed to claim Firestore analysis lease:", leaseErr.message);
      docRef = null;
    }
  }

  let imagePart = null;
  let imageWarning = null;

  if (hasImage) {
    try {
      imagePart = await fetchImageAsInlineData(normalized.imageUrl);
    } catch (imgErr) {
      imageWarning = imgErr?.message || "Image could not be fetched";
      console.warn(
        `Vision agent falling back to text-only for ${docId}: ${imageWarning}`
      );
    }
  }

  const imageAnalyzed = Boolean(imagePart);
  const analysisMode = imageAnalyzed ? "multimodal" : "text_only";
  const prompt = buildVisionPrompt(normalized, imageAnalyzed);
  const parts = imagePart ? [{ text: prompt }, imagePart] : [{ text: prompt }];

  try {
    const rawJson = await generateStructuredJson({
      parts,
      responseSchema: VISION_RESPONSE_SCHEMA,
      model,
    });

    const validated = validateVisionAnalysis(rawJson, {
      imageAnalyzed,
      analysisMode,
    });

    const completedAt = new Date().toISOString();
    const successPayload = {
      ...baseMetadata,
      status: "completed",
      imageAnalyzed,
      analysisMode,
      ...(imageWarning ? { imageWarning } : {}),
      analysis: validated,
      attemptCount,
      error: null,
      analyzedAt: completedAt,
      updatedAt: completedAt,
    };

    let persisted = false;
    if (docRef && lockToken) {
      await finalizeLeaseRecord(docRef, lockToken, successPayload);
      persisted = true;
    } else {
      const persistence = await saveAnalysisRecord(docId, successPayload);
      persisted = persistence.stored;
    }

    if (!options.skipMatching) {
      import("./matchingAgent.js")
        .then(({ triggerMatchingForReportAsync }) => {
          triggerMatchingForReportAsync(report, normalized.category);
        })
        .catch((matchErr) => {
          console.error("Failed to schedule matching:", matchErr.message);
        });
    }

    return {
      ok: true,
      docId,
      persisted,
      ...successPayload,
    };
  } catch (err) {
    const errorMessage =
      err instanceof AiServiceError
        ? err.message
        : "Vision analysis failed unexpectedly";

    const failedAt = new Date().toISOString();
    const failurePayload = {
      ...baseMetadata,
      status: "failed",
      imageAnalyzed: false,
      analysisMode,
      ...(imageWarning ? { imageWarning } : {}),
      analysis: null,
      attemptCount,
      error: errorMessage,
      analyzedAt: failedAt,
      updatedAt: failedAt,
    };

    try {
      if (docRef && lockToken) {
        await finalizeLeaseRecord(docRef, lockToken, failurePayload);
      } else {
        await saveAnalysisRecord(docId, failurePayload);
      }
    } catch (storeErr) {
      console.error("Failed to store failed AI analysis:", storeErr.message);
    }

    return { ok: false, docId, ...failurePayload };
  }
}

/**
 * Vision Intelligence Agent with single-flight deduplication: concurrent calls
 * for the same (category, reportId) share one in-flight execution instead of
 * triggering duplicate Gemini API calls.
 */
export async function analyzeReportWithVision(report, category, options = {}) {
  const normalized = normalizeReportInput(report, category);
  if (!normalized.reportId || !normalized.category) {
    throw new AiServiceError(
      "INVALID_REPORT",
      "reportId and category are required for AI analysis",
      400
    );
  }

  const docId = getAnalysisDocId(normalized.category, normalized.reportId);
  if (inFlightAnalyses.has(docId)) {
    return inFlightAnalyses.get(docId);
  }

  const promise = executeVisionAnalysis(report, category, options).finally(
    () => {
      inFlightAnalyses.delete(docId);
    }
  );
  inFlightAnalyses.set(docId, promise);
  return promise;
}

/**
 * Schedules Vision Intelligence Analysis asynchronously so HTTP report
 * creation responses are never delayed or broken by AI/Firestore errors.
 * Deduplicates concurrent triggers for the same report.
 */
export function triggerVisionAnalysisAsync(report, category) {
  const normalized = normalizeReportInput(report, category);
  if (!normalized.reportId || !normalized.category) return;

  const docId = getAnalysisDocId(normalized.category, normalized.reportId);
  if (inFlightAnalyses.has(docId)) {
    return;
  }

  setImmediate(async () => {
    try {
      const result = await analyzeReportWithVision(report, category);
      if (!result.ok) {
        console.warn(
          `AI vision analysis ${result.status} for ${result.docId}: ${result.error}`
        );
      } else if (!result.idempotentHit) {
        console.log(
          `AI vision analysis completed for ${result.docId} (${result.analysisMode})`
        );
      }
    } catch (err) {
      console.error("Unexpected async vision analysis error:", err.message);
    }
  });
}

export function _getInFlightCount() {
  return inFlightAnalyses.size;
}
