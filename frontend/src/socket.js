// src/socket.js
import { io } from "socket.io-client";
import BACKEND_URL from "./config";

let activeAuthToken = null;

function readStoredToken() {
  if (typeof localStorage === "undefined") return "";
  return localStorage.getItem("jwt_token") || "";
}

const socket = io(BACKEND_URL, {
  transports: ["polling", "websocket"],
  path: "/socket.io/",
  reconnectionAttempts: 5,
  reconnectionDelay: 1000,
  timeout: 20000,
  autoConnect: false,
  auth: (cb) => {
    cb({ token: readStoredToken() });
  },
});

/**
 * Connects (or reconnects if the JWT changed) and joins the authenticated
 * user's private notification room derived server-side from the JWT.
 */
export function joinAuthenticatedUserRoom() {
  const token = readStoredToken();
  if (!token) {
    return;
  }

  if (socket.connected && activeAuthToken && activeAuthToken !== token) {
    socket.disconnect();
  }

  activeAuthToken = token;

  if (!socket.connected) {
    socket.connect();
  } else {
    socket.emit("joinUserRoom");
  }
}

export function clearAuthenticatedUserRoom() {
  activeAuthToken = null;
  if (socket.connected) {
    socket.disconnect();
  }
}

socket.on("connect_error", (err) => {
  console.log(`Connection error: ${err.message}`);
});

socket.on("connect", () => {
  const token = readStoredToken();
  if (!token) {
    socket.disconnect();
    return;
  }
  activeAuthToken = token;
  socket.emit("joinUserRoom");
});

// Auto-connect on load only when an authenticated session token is present
if (readStoredToken()) {
  joinAuthenticatedUserRoom();
}

export default socket;
