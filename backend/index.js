import express, { json } from "express";
import dotenv from "dotenv";
import UserRoute from "./routes/UserRoute.js";
import { initFirebaseAdmin } from "./config/firebase.js";
import mongoose from "mongoose";
import cors from "cors";
import { createServer } from "http"; // for socket.io
import { Server } from "socket.io"; // socket.io server
import {
  attachSocketHandlers,
  setSocketServer,
} from "./services/socketService.js";

dotenv.config();
console.log("Cloudinary check:", Boolean(process.env.CLOUD_NAME));
const firebaseInit = initFirebaseAdmin();
console.log(
  "Firebase Admin check:",
  firebaseInit.configured ? `configured (${firebaseInit.credentialSource})` : "not configured"
);

const app = express();

// CORS configuration
const corsOptions = {
  origin: [
    "http://localhost:5173",
    "http://localhost:5174",
    "https://lost-found-hnh6kt1g5-rohanaithas-projects.vercel.app",
    "https://lost-found-one-omega.vercel.app",
  ],
  credentials: true,
};

app.use(cors(corsOptions));
app.use(json());

// Create HTTP server first
const server = createServer(app);

// Socket.io setup - MUST be before routes
const io = new Server(server, {
  cors: corsOptions,
  path: "/socket.io/",
  transports: ["polling", "websocket"],
  pingTimeout: 20000,
  pingInterval: 10000,
  cookie: false,
});
setSocketServer(io);
attachSocketHandlers(io);

// MongoDB connection
const URI = process.env.MONGO_URI;
mongoose
  .connect(URI)
  .then(() => {
    console.log("mongo connection success");
  })
  .catch((err) => {
    console.error("MongoDB connection error:", err.message);
  });

// Add Socket.IO route to verify it's working
app.get("/socket.io/", (req, res) => {
  res.send("Socket.IO endpoint is running");
});

// Existing routes
app.use("/", UserRoute);
// NOTE: store endpoints are now provided via UserRoute (e.g. GET /store/products)

// Start the server (use server.listen, not app.listen)
const PORT = process.env.PORT || 5000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
  console.log("Socket.IO server is ready");
});

// Export server instead of app for proper Socket.IO handling
export default server;
