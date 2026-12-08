import mongoose from "mongoose";
import { checkFirestoreHealth } from "../config/firestore.js";

const MONGO_STATES = {
  0: "disconnected",
  1: "connected",
  2: "connecting",
  3: "disconnecting",
};

/**
 * Returns non-sensitive service health and configuration readiness.
 * Never exposes secrets, URIs, tokens, private keys, or credentials.
 */
export const getHealth = async (req, res) => {
  try {
    const mongoReadyState = mongoose.connection.readyState;
    const mongoConnected = mongoReadyState === 1;
    const firestore = await checkFirestoreHealth();

    const config = {
      mongoUriConfigured: Boolean(process.env.MONGO_URI),
      jwtSecretConfigured: Boolean(process.env.JWT_SECRET),
      cloudinaryConfigured: Boolean(process.env.CLOUD_NAME),
      firebaseConfigured: firestore.configured,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    };

    const status = mongoConnected ? "ok" : "degraded";
    const httpStatus = mongoConnected ? 200 : 503;

    return res.status(httpStatus).json({
      status,
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      services: {
        mongodb: {
          connected: mongoConnected,
          state: MONGO_STATES[mongoReadyState] || "unknown",
        },
        firestore,
        cloudinary: {
          configured: config.cloudinaryConfigured,
        },
        gemini: {
          configured: config.geminiConfigured,
        },
        jwt: {
          configured: config.jwtSecretConfigured,
        },
      },
      config,
    });
  } catch {
    return res.status(500).json({
      status: "error",
      timestamp: new Date().toISOString(),
      message: "Health check failed",
    });
  }
};
