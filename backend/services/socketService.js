import { verifyAuthToken } from "../middleware/AuthMiddleware.js";

let ioInstance = null;

export function setSocketServer(io) {
  ioInstance = io || null;
}

export function getSocketServer() {
  return ioInstance;
}

export function getUserRoom(userId) {
  return `user:${String(userId)}`;
}

function extractSocketToken(socket) {
  const authToken = socket?.handshake?.auth?.token;
  if (typeof authToken === "string" && authToken.trim()) {
    const trimmed = authToken.trim();
    return trimmed.startsWith("Bearer ") ? trimmed.slice(7).trim() : trimmed;
  }

  const headerAuth = socket?.handshake?.headers?.authorization;
  if (typeof headerAuth === "string" && headerAuth.startsWith("Bearer ")) {
    return headerAuth.slice(7).trim();
  }

  return "";
}

/**
 * Socket.IO connection authentication middleware.
 * Validates the JWT using the exact same JWT_SECRET & payload rules as
 * Express authMiddleware and binds socket.userId from the verified token.
 */
export function authenticateSocketMiddleware(socket, next) {
  try {
    const token = extractSocketToken(socket);
    const decoded = verifyAuthToken(token);
    socket.user = decoded;
    socket.userId = String(decoded.id);
    return next();
  } catch {
    return next(new Error("Unauthorized: valid JWT required"));
  }
}

/**
 * Registers Socket.IO connection, private notification room, and legacy chat
 * room handlers on an authenticated Socket.IO server.
 */
export function attachSocketHandlers(io) {
  io.use(authenticateSocketMiddleware);

  io.on("connection", (socket) => {
    const authenticatedUserId = socket.userId;
    console.log("User connected:", socket.id);

    // Always bind the socket to its own verified user notification room
    if (authenticatedUserId) {
      socket.join(getUserRoom(authenticatedUserId));
    }

    // Legacy chat room join (reject reserved user: notification rooms)
    socket.on("joinRoom", (roomId, ack) => {
      if (
        typeof roomId !== "string" ||
        !roomId.trim() ||
        roomId.trim().startsWith("user:")
      ) {
        if (typeof ack === "function") {
          ack({ ok: false, error: "Invalid or reserved room id" });
        }
        return;
      }
      const cleanRoom = roomId.trim();
      socket.join(cleanRoom);
      console.log(`User ${socket.id} joined room: ${cleanRoom}`);
      if (typeof ack === "function") {
        ack({ ok: true, room: cleanRoom });
      }
    });

    // User-scoped notification room: strictly derive userId from verified JWT
    socket.on("joinUserRoom", (requestedUserId, ack) => {
      if (!authenticatedUserId) {
        if (typeof ack === "function") ack({ ok: false, error: "Unauthorized" });
        return;
      }

      // Reject attempts to impersonate another user's notification room
      if (
        requestedUserId !== undefined &&
        requestedUserId !== null &&
        typeof requestedUserId !== "function" &&
        String(requestedUserId).trim() !== "" &&
        String(requestedUserId).trim() !== authenticatedUserId
      ) {
        const errPayload = {
          code: "FORBIDDEN_ROOM",
          message: "Cannot join another user's private notification room",
        };
        socket.emit("socketError", errPayload);
        if (typeof ack === "function") {
          ack({ ok: false, ...errPayload });
        }
        return;
      }

      const ownRoom = getUserRoom(authenticatedUserId);
      socket.join(ownRoom);
      if (typeof ack === "function") {
        ack({ ok: true, room: ownRoom });
      } else if (typeof requestedUserId === "function") {
        requestedUserId({ ok: true, room: ownRoom });
      }
    });

    // Legacy chat message broadcast
    socket.on("sendMessage", ({ roomId, message } = {}) => {
      if (
        typeof roomId !== "string" ||
        !roomId.trim() ||
        roomId.trim().startsWith("user:")
      ) {
        return;
      }
      const cleanRoom = roomId.trim();
      socket.to(cleanRoom).emit("receiveMessage", message);
      console.log(
        `Message broadcast to room ${cleanRoom}: ${JSON.stringify(message)}`
      );
    });

    socket.on("disconnect", () => {
      console.log("User disconnected:", socket.id);
    });
  });
}

/**
 * Emits a real-time event to a user's Socket.IO room when Socket.IO is active.
 */
export function emitToUser(userId, eventName, payload) {
  if (!ioInstance || !userId) return false;
  try {
    ioInstance.to(getUserRoom(userId)).emit(eventName, payload);
    return true;
  } catch {
    return false;
  }
}
