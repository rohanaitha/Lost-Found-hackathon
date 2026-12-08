import mongoose from "mongoose";
import Chat from "../model/Chat.js";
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
 * Verifies against MongoDB that the authenticated user is a member of the
 * requested Chat document. Safely rejects invalid ObjectIds without throwing.
 */
export async function verifyChatMembership(roomId, userId, ChatModel = Chat) {
  const cleanRoom = typeof roomId === "string" ? roomId.trim() : "";
  const cleanUser = typeof userId === "string" ? userId.trim() : String(userId || "");

  if (
    !mongoose.Types.ObjectId.isValid(cleanRoom) ||
    !mongoose.Types.ObjectId.isValid(cleanUser)
  ) {
    return false;
  }

  try {
    const found = await ChatModel.exists({
      _id: cleanRoom,
      members: cleanUser,
    });
    return Boolean(found);
  } catch (err) {
    console.error("Chat membership check failed:", err.message);
    return false;
  }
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

function sendAck(ack, payload) {
  if (typeof ack === "function") {
    ack(payload);
  }
}

/**
 * Registers Socket.IO connection, private notification room, and authorized
 * chat room handlers on an authenticated Socket.IO server.
 */
export function attachSocketHandlers(io, options = {}) {
  const verifyMembership =
    typeof options.verifyChatMembership === "function"
      ? options.verifyChatMembership
      : verifyChatMembership;

  io.use(authenticateSocketMiddleware);

  io.on("connection", (socket) => {
    const authenticatedUserId = socket.userId;
    console.log("User connected:", socket.id);

    // Always bind the socket to its own verified user notification room
    if (authenticatedUserId) {
      socket.join(getUserRoom(authenticatedUserId));
    }

    // Chat room join: requires valid roomId, non-reserved namespace, and Chat.members membership
    socket.on("joinRoom", async (roomId, ack) => {
      try {
        if (
          typeof roomId !== "string" ||
          !roomId.trim() ||
          roomId.trim().startsWith("user:")
        ) {
          sendAck(ack, {
            ok: false,
            code: "INVALID_ROOM",
            error: "Invalid or reserved room id",
          });
          return;
        }

        const cleanRoom = roomId.trim();
        const isMember = await verifyMembership(cleanRoom, authenticatedUserId);

        if (!isMember) {
          const errPayload = {
            code: "FORBIDDEN_ROOM",
            message: "You are not a member of this chat room",
          };
          socket.emit("socketError", errPayload);
          sendAck(ack, {
            ok: false,
            code: "FORBIDDEN_ROOM",
            error: errPayload.message,
          });
          return;
        }

        socket.join(cleanRoom);
        console.log(`User ${socket.id} joined room: ${cleanRoom}`);
        sendAck(ack, { ok: true, room: cleanRoom });
      } catch (err) {
        console.error("joinRoom error:", err.message);
        sendAck(ack, {
          ok: false,
          code: "JOIN_ROOM_FAILED",
          error: "Failed to join chat room",
        });
      }
    });

    // User-scoped notification room: strictly derive userId from verified JWT
    socket.on("joinUserRoom", (requestedUserId, ack) => {
      if (!authenticatedUserId) {
        sendAck(ack, { ok: false, error: "Unauthorized" });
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
        sendAck(ack, { ok: false, ...errPayload });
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

    // Chat message broadcast: verify room, message payload, and Chat.members membership
    socket.on("sendMessage", async (payload, ack) => {
      try {
        const roomId = payload?.roomId;
        const message = payload?.message;

        if (
          typeof roomId !== "string" ||
          !roomId.trim() ||
          roomId.trim().startsWith("user:")
        ) {
          sendAck(ack, {
            ok: false,
            code: "INVALID_ROOM",
            error: "Invalid or reserved room id",
          });
          return;
        }

        if (
          !message ||
          typeof message !== "object" ||
          Array.isArray(message) ||
          typeof message.text !== "string" ||
          !message.text.trim() ||
          message.text.trim().length > 4000
        ) {
          sendAck(ack, {
            ok: false,
            code: "INVALID_MESSAGE",
            error: "Message must include non-empty text",
          });
          return;
        }

        const cleanRoom = roomId.trim();
        const isMember = await verifyMembership(cleanRoom, authenticatedUserId);

        if (!isMember) {
          const errPayload = {
            code: "FORBIDDEN_ROOM",
            message: "You are not authorized to send messages to this chat room",
          };
          socket.emit("socketError", errPayload);
          sendAck(ack, {
            ok: false,
            code: "FORBIDDEN_ROOM",
            error: errPayload.message,
          });
          return;
        }

        const outboundMessage = {
          ...message,
          sender: authenticatedUserId,
          text: message.text.trim(),
          createdAt: message.createdAt || new Date().toISOString(),
        };

        socket.to(cleanRoom).emit("receiveMessage", outboundMessage);
        console.log(
          `Message broadcast to room ${cleanRoom}: ${JSON.stringify(outboundMessage)}`
        );
        sendAck(ack, {
          ok: true,
          room: cleanRoom,
          message: outboundMessage,
        });
      } catch (err) {
        console.error("sendMessage error:", err.message);
        sendAck(ack, {
          ok: false,
          code: "SEND_MESSAGE_FAILED",
          error: "Failed to send message",
        });
      }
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
