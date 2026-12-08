import {
  analyzeReportWithVision,
  getStoredVisionAnalysis,
} from "../agents/visionIntelligenceAgent.js";
import {
  VerificationError,
  getVerificationSessionById,
  startVerificationSession,
  submitVerificationAnswers,
} from "../agents/ownershipVerificationAgent.js";
import {
  MatchingError,
  findAndStoreMatchesForReport,
  getMatchDetailsById,
  listMatchesForUser,
} from "../agents/matchingAgent.js";
import {
  RecoveryError,
  confirmOrCancelRecovery,
  getRecoveryById,
  listRecoveriesForUser,
  resolveManualReviewSession,
  startRecoverySession,
} from "../agents/recoveryAgent.js";
import {
  isValidObjectId,
  resolveCategoryModel,
} from "../utils/reportRegistry.js";

function isReportOwner(report, userId) {
  if (!report?.userId || !userId) return false;
  return String(report.userId) === String(userId);
}

/**
 * Strips internal lock metadata and verification-sensitive details from stored
 * AI analyses. Owners see their own report's full analysis; other authenticated
 * users see only non-identifying public fields for community reports.
 */
export function sanitizeAnalysisForViewer(record, { isOwner }) {
  if (!record || typeof record !== "object") return null;

  const publicAnalysis =
    record.analysis && typeof record.analysis === "object"
      ? {
          itemType: record.analysis.itemType,
          summary: record.analysis.summary,
          primaryColors: record.analysis.primaryColors,
          secondaryColors: record.analysis.secondaryColors,
          brandOrMaker: record.analysis.brandOrMaker,
          modelOrEdition: record.analysis.modelOrEdition,
          materials: record.analysis.materials,
          condition: record.analysis.condition,
          semanticTags: record.analysis.semanticTags,
          locationHints: record.analysis.locationHints,
          imageAnalyzed: record.analysis.imageAnalyzed,
          analysisMode: record.analysis.analysisMode,
        }
      : null;

  if (!isOwner) {
    return {
      reportId: record.reportId,
      category: record.category,
      reportType: record.reportType,
      status: record.status,
      hasImage: Boolean(record.hasImage),
      imageAnalyzed: Boolean(record.imageAnalyzed),
      analysisMode: record.analysisMode || null,
      analyzedAt: record.analyzedAt || null,
      analysis: record.status === "completed" ? publicAnalysis : null,
    };
  }

  const { lockToken, lockExpiresAt, ...ownerSafe } = record;
  return ownerSafe;
}

/**
 * POST /ai/analyze/:category/:id
 */
export const analyzeExistingReport = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const { key: category, model } = resolveCategoryModel(req.params.category);
    const { id } = req.params;

    if (!model) {
      return res.status(400).json({ message: "Invalid report category" });
    }
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid report id" });
    }

    const report = await model.findById(id);
    if (!report) {
      return res.status(404).json({ message: "Report not found" });
    }

    if (!isReportOwner(report, req.user.id)) {
      return res.status(403).json({
        message: "Forbidden: you are not authorized to analyze this report",
      });
    }

    const force =
      req.query?.force === "true" || req.body?.force === true;

    const result = await analyzeReportWithVision(report, category, { force });
    const sanitized = sanitizeAnalysisForViewer(result, { isOwner: true });

    if (result.inProgress || result.status === "processing") {
      return res.status(202).json({
        message: "AI vision analysis is already in progress",
        ...sanitized,
      });
    }

    if (!result.ok) {
      const httpStatus = result.status === "skipped" ? 503 : 502;
      return res.status(httpStatus).json({
        message: "AI vision analysis did not complete",
        ...sanitized,
      });
    }

    return res.status(200).json(sanitized);
  } catch (err) {
    console.error("Error in analyzeExistingReport:", err.message);
    return res.status(500).json({
      message: "Failed to run AI vision analysis",
    });
  }
};

/**
 * GET /ai/analysis/:category/:id
 */
export const getReportAnalysis = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const { key: category, model } = resolveCategoryModel(req.params.category);
    const { id } = req.params;

    if (!model) {
      return res.status(400).json({ message: "Invalid report category" });
    }
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid report id" });
    }

    const report = await model.findById(id).select("userId");
    if (!report) {
      return res.status(404).json({ message: "Report not found" });
    }

    const stored = await getStoredVisionAnalysis(category, id);
    if (!stored) {
      return res.status(404).json({
        message: "AI analysis not found for this report",
      });
    }

    const isOwner = isReportOwner(report, req.user.id);
    return res.status(200).json(sanitizeAnalysisForViewer(stored, { isOwner }));
  } catch (err) {
    console.error("Error in getReportAnalysis:", err.message);
    return res.status(500).json({
      message: "Failed to fetch AI analysis",
    });
  }
};

function handleVerificationError(res, err, fallbackMessage) {
  if (err instanceof VerificationError) {
    return res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
    });
  }
  console.error(fallbackMessage, err?.message);
  return res.status(500).json({ message: fallbackMessage });
}

/**
 * POST /ai/verification/:matchId/start
 */
export const startVerification = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const result = await startVerificationSession({
      matchId: req.params.matchId,
      userId: req.user.id,
    });

    return res.status(result.created ? 201 : 200).json(result.session);
  } catch (err) {
    return handleVerificationError(
      res,
      err,
      "Failed to start ownership verification session"
    );
  }
};

/**
 * POST /ai/verification/:sessionId/answer
 */
export const submitVerificationAnswer = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const session = await submitVerificationAnswers({
      sessionId: req.params.sessionId,
      userId: req.user.id,
      answers: req.body?.answers,
      submissionId: req.body?.submissionId || req.headers["x-idempotency-key"],
    });

    return res.status(200).json(session);
  } catch (err) {
    return handleVerificationError(
      res,
      err,
      "Failed to evaluate ownership verification answers"
    );
  }
};

/**
 * GET /ai/verification/:sessionId
 */
export const getVerificationSession = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const session = await getVerificationSessionById({
      sessionId: req.params.sessionId,
      userId: req.user.id,
    });

    return res.status(200).json(session);
  } catch (err) {
    return handleVerificationError(
      res,
      err,
      "Failed to fetch ownership verification session"
    );
  }
};

function handleMatchingError(res, err, fallbackMessage) {
  if (err instanceof MatchingError) {
    return res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
    });
  }
  console.error(fallbackMessage, err?.message);
  return res.status(500).json({ message: fallbackMessage });
}

/**
 * GET /ai/matches
 */
export const getMyMatches = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const matches = await listMatchesForUser({
      userId: req.user.id,
      role: req.query?.role || null,
      category: req.query?.category || null,
      status: req.query?.status || null,
    });

    return res.status(200).json({
      count: matches.length,
      matches,
    });
  } catch (err) {
    return handleMatchingError(res, err, "Failed to list potential matches");
  }
};

/**
 * GET /ai/matches/:matchId
 */
export const getMatchById = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const match = await getMatchDetailsById({
      matchId: req.params.matchId,
      userId: req.user.id,
    });

    return res.status(200).json(match);
  } catch (err) {
    return handleMatchingError(res, err, "Failed to fetch match details");
  }
};

/**
 * POST /ai/matches/recompute/:category/:id
 */
export const recomputeReportMatches = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const { key: category, model } = resolveCategoryModel(req.params.category);
    const { id } = req.params;

    if (!model) {
      return res.status(400).json({ message: "Invalid report category" });
    }
    if (!isValidObjectId(id)) {
      return res.status(400).json({ message: "Invalid report id" });
    }

    const report = await model.findById(id);
    if (!report) {
      return res.status(404).json({ message: "Report not found" });
    }

    if (!isReportOwner(report, req.user.id)) {
      return res.status(403).json({
        message: "Forbidden: you are not authorized to recompute matches for this report",
      });
    }

    const result = await findAndStoreMatchesForReport(report, category);
    return res.status(200).json({
      sourceReportId: result.sourceReportId,
      category: result.category,
      candidatesScanned: result.candidatesScanned,
      matchesFound: result.matchesFound,
      persisted: result.persisted,
      matches: result.matches.map((m) => ({
        matchId: m.matchId,
        lostReportId: m.lostReportId,
        foundReportId: m.foundReportId,
        category: m.category,
        score: m.score,
        explanation: m.explanation,
        matchedFields: m.matchedFields,
        scoreBreakdown: m.scoreBreakdown,
        status: m.status,
      })),
    });
  } catch (err) {
    return handleMatchingError(res, err, "Failed to recompute matches");
  }
};

function handleRecoveryError(res, err, fallbackMessage) {
  if (err instanceof RecoveryError) {
    return res.status(err.statusCode).json({
      code: err.code,
      message: err.message,
    });
  }
  console.error(fallbackMessage, err?.message);
  return res.status(500).json({ message: fallbackMessage });
}

/**
 * POST /ai/recovery/:matchId/start
 */
export const startRecovery = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const result = await startRecoverySession({
      matchId: req.params.matchId,
      userId: req.user.id,
    });

    return res.status(result.created ? 201 : 200).json(result.recovery);
  } catch (err) {
    return handleRecoveryError(res, err, "Failed to start recovery");
  }
};

/**
 * POST /ai/recovery/:recoveryId/confirm
 */
export const confirmRecovery = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const recovery = await confirmOrCancelRecovery({
      recoveryId: req.params.recoveryId,
      userId: req.user.id,
      action: req.body?.action || "confirm",
      note: req.body?.note || null,
      reason: req.body?.reason || null,
      confirmationId:
        req.body?.confirmationId || req.headers["x-idempotency-key"] || null,
    });

    return res.status(200).json(recovery);
  } catch (err) {
    return handleRecoveryError(res, err, "Failed to update recovery status");
  }
};

/**
 * GET /ai/recovery/:recoveryId
 */
export const getRecoveryDetails = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const recovery = await getRecoveryById({
      recoveryId: req.params.recoveryId,
      userId: req.user.id,
    });

    return res.status(200).json(recovery);
  } catch (err) {
    return handleRecoveryError(res, err, "Failed to fetch recovery details");
  }
};

/**
 * GET /ai/recovery
 */
export const getMyRecoveries = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const recoveries = await listRecoveriesForUser({
      userId: req.user.id,
      status: req.query?.status || null,
    });

    return res.status(200).json({
      count: recoveries.length,
      recoveries,
    });
  } catch (err) {
    return handleRecoveryError(res, err, "Failed to list recoveries");
  }
};

/**
 * POST /ai/verification/:sessionId/manual-review
 */
export const resolveManualReview = async (req, res) => {
  try {
    if (!req.user?.id) {
      return res.status(401).json({ message: "Unauthorized" });
    }

    const result = await resolveManualReviewSession({
      sessionId: req.params.sessionId,
      reviewerUserId: req.user.id,
      decision: req.body?.decision,
      reason: req.body?.reason,
    });

    return res.status(200).json(result);
  } catch (err) {
    return handleRecoveryError(res, err, "Failed to resolve manual review");
  }
};
