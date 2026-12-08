import "../config/env.js";
import express from "express";
import cors from "cors";
import UserRoute from "../routes/UserRoute.js";
import { initFirebaseAdmin } from "../config/firebase.js";
import {
  createMongoReadyMiddleware,
  ensureMongoConnected,
} from "../config/mongo.js";

const app = express();

app.use(cors({
  origin: [
    "http://localhost:5173",
    "http://localhost:5174",
    "https://lost-found-one-omega.vercel.app",
    "https://lost-found-hnh6kt1g5-rohanaithas-projects.vercel.app",
  ],
  credentials: true,
}));

app.use(express.json());

initFirebaseAdmin();
ensureMongoConnected();

app.use(createMongoReadyMiddleware({ reconnectOnRequest: true }));
app.use("/", UserRoute);

export default app;
