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

app.use(cors(createCorsOptions()));

app.use(express.json());

initFirebaseAdmin();
ensureMongoConnected();

app.use(createMongoReadyMiddleware({ reconnectOnRequest: true }));
app.use("/", UserRoute);

export default app;
