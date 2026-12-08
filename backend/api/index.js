import "../config/env.js";
import express from "express";
import cors from "cors";
import { createCorsOptions } from "../config/cors.js";
import UserRoute from "../routes/UserRoute.js";
import { initFirebaseAdmin } from "../config/firebase.js";
import {
  createMongoReadyMiddleware,
  ensureMongoConnected,
} from "../config/mongo.js";

const app = express();

app.set("trust proxy", 1);
app.use(cors(createCorsOptions()));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

initFirebaseAdmin();
ensureMongoConnected({ maxRetries: 1, baseDelayMs: 500 });

app.get("/", (_req, res) => {
  res.status(200).json({
    ok: true,
    service: "lost-found-backend",
    health: "/health",
  });
});

app.use(createMongoReadyMiddleware({ reconnectOnRequest: true }));
app.use("/", UserRoute);

export default app;
