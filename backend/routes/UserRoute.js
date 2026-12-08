import {
  adduser,
  getMyProfile,
  loginUser,
  updateAvatar,
} from "../controllers/ModelController.js";
import {
  getProducts,
  regenerateProducts,
  getProductById,
} from "../controllers/StoreController.js";
import express from "express";
import authMiddleware from "../middleware/AuthMiddleware.js";
import {
  getReports,
  myPosts,
  otherPosts,
  searchPosts,
} from "../controllers/ReportController.js";
import { createDocs, docReports } from "../controllers/DocController.js";
import {
  createClothes,
  getClothesReports,
} from "../controllers/ClothController.js";
import {
  createAccessory,
  getAccessories,
} from "../controllers/AccesoriesController.js";
import { createJewellery } from "../controllers/JewelleryController.js";
import { createElectronics } from "../controllers/ElectronicsController.js";
import { getOtherProfile } from "../controllers/OtherController.js";
import { getNotifications } from "../controllers/NotificationController.js";
import { getPostByCategoryAndId } from "../controllers/ReportController.js";
import {
  createOrGetChat,
  getMessages,
  addMessage,
  getInbox,
} from "../controllers/ChatController.js";
import { getHealth } from "../controllers/HealthController.js";
import {
  analyzeExistingReport,
  getReportAnalysis,
  startVerification,
  submitVerificationAnswer,
  getVerificationSession,
  getMyMatches,
  getMatchById,
  recomputeReportMatches,
  startRecovery,
  confirmRecovery,
  getRecoveryDetails,
  getMyRecoveries,
  resolveManualReview,
} from "../controllers/AiController.js";
import { createRateLimiter } from "../middleware/rateLimitMiddleware.js";
const router = express.Router();

const verificationStartLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 10,
  prefix: "verify_start",
  message: "Too many verification start requests. Please wait a minute.",
});
const verificationAnswerLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  prefix: "verify_answer",
  message: "Too many verification answer attempts. Please wait a minute.",
});
const verificationReadLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  prefix: "verify_read",
});
const matchingReadLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  prefix: "match_read",
});
const matchingRecomputeLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  prefix: "match_recompute",
  message: "Too many match recompute requests. Please wait a minute.",
});
const recoveryWriteLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 15,
  prefix: "recovery_write",
  message: "Too many recovery actions. Please wait a minute.",
});
const recoveryReadLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 60,
  prefix: "recovery_read",
});

router.get("/health", getHealth);
router.get("/health/config", getHealth);
router.post("/ai/analyze/:category/:id", authMiddleware, analyzeExistingReport);
router.get("/ai/analysis/:category/:id", authMiddleware, getReportAnalysis);
router.get("/ai/matches", authMiddleware, matchingReadLimiter, getMyMatches);
router.get("/ai/matches/:matchId", authMiddleware, matchingReadLimiter, getMatchById);
router.post(
  "/ai/matches/recompute/:category/:id",
  authMiddleware,
  matchingRecomputeLimiter,
  recomputeReportMatches
);
router.post(
  "/ai/verification/:matchId/start",
  authMiddleware,
  verificationStartLimiter,
  startVerification
);
router.post(
  "/ai/verification/:sessionId/answer",
  authMiddleware,
  verificationAnswerLimiter,
  submitVerificationAnswer
);
router.get(
  "/ai/verification/:sessionId",
  authMiddleware,
  verificationReadLimiter,
  getVerificationSession
);
router.post(
  "/ai/verification/:sessionId/manual-review",
  authMiddleware,
  recoveryWriteLimiter,
  resolveManualReview
);
router.post(
  "/ai/recovery/:matchId/start",
  authMiddleware,
  recoveryWriteLimiter,
  startRecovery
);
router.post(
  "/ai/recovery/:recoveryId/confirm",
  authMiddleware,
  recoveryWriteLimiter,
  confirmRecovery
);
router.get(
  "/ai/recovery",
  authMiddleware,
  recoveryReadLimiter,
  getMyRecoveries
);
router.get(
  "/ai/recovery/:recoveryId",
  authMiddleware,
  recoveryReadLimiter,
  getRecoveryDetails
);

router.post("/register", adduser);
router.post("/login", loginUser);
router.get("/myprofile", authMiddleware, getMyProfile);
router.post("/electronics", authMiddleware, createElectronics);
router.post("/jewellery", authMiddleware, createJewellery);
router.post("/docs", authMiddleware, createDocs);
router.post("/clothes", authMiddleware, createClothes);
router.post("/accesories", authMiddleware, createAccessory);
router.get("/acces", authMiddleware, getAccessories);
router.get("/reports", authMiddleware, getReports);
router.put("/update-avatar", authMiddleware, updateAvatar);
router.get("/docreport", authMiddleware, docReports);
router.get("/clothreport", authMiddleware, getClothesReports);
router.get("/myPosts", authMiddleware, myPosts);
router.get("/profile/:fullName", getOtherProfile);
router.get("/posts/:profileId", otherPosts);
router.get("/searchResults/:title", searchPosts);
router.get("/me", authMiddleware, getNotifications);
router.get("/post/:category/:id", authMiddleware, getPostByCategoryAndId);
router.post("/chat/room", createOrGetChat); // create or get a room
router.get("/chat/:roomId", getMessages); // get messages
router.post("/chat/:roomId/message", addMessage); // send/save message
router.get("/inbox", authMiddleware, getInbox); // get all conversations

// Store endpoints (premium vault)
router.get("/store/products", getProducts);
router.get("/store/products/:id", getProductById);
router.post("/store/regenerate", authMiddleware, regenerateProducts);

export default router;
