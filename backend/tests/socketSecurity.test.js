import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { io as ioClient } from "../../frontend/node_modules/socket.io-client/build/esm/index.js";
import {
  attachSocketHandlers,
  emitToUser,
  setSocketServer,
} from "../services/socketService.js";

function signToken(payload, opts = {}) {
  return jwt.sign(payload, process.env.JWT_SECRET || "defaultSecret", opts);
}

async function withSocketServer(fn) {
  const httpServer = createServer();
  const io = new Server(httpServer, {
    path: "/socket.io/",
    transports: ["polling", "websocket"],
  });
  setSocketServer(io);
  attachSocketHandlers(io);

  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const { port } = httpServer.address();
  const url = `http://127.0.0.1:${port}`;

  try {
    await fn({ url, io });
  } finally {
    setSocketServer(null);
    await new Promise((resolve) => io.close(resolve));
  }
}

function connectClient(url, { token, headers } = {}) {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      path: "/socket.io/",
      transports: ["polling"],
      reconnection: false,
      ...(token !== undefined ? { auth: { token } } : {}),
      ...(headers ? { extraHeaders: headers } : {}),
    });

    const timer = setTimeout(() => {
      client.disconnect();
      reject(new Error("Timed out waiting for socket connection"));
    }, 4000);

    client.on("connect", () => {
      clearTimeout(timer);
      resolve(client);
    });

    client.on("connect_error", (err) => {
      clearTimeout(timer);
      client.disconnect();
      reject(err);
    });
  });
}

test("rejects unauthenticated, invalid, expired, and missing-id Socket.IO connections", async () => {
  await withSocketServer(async ({ url }) => {
    // 1. Missing token
    await assert.rejects(
      () => connectClient(url),
      (err) => /Unauthorized/i.test(err.message)
    );

    // 2. Invalid signature
    const badSig = jwt.sign({ id: "u1" }, "wrong-secret");
    await assert.rejects(
      () => connectClient(url, { token: badSig }),
      (err) => /Unauthorized/i.test(err.message)
    );

    // 3. Expired token
    const expired = signToken({ id: "u1" }, { expiresIn: "-10s" });
    await assert.rejects(
      () => connectClient(url, { token: expired }),
      (err) => /Unauthorized/i.test(err.message)
    );

    // 4. Token missing id payload
    const missingId = signToken({ email: "no-id@example.com" });
    await assert.rejects(
      () => connectClient(url, { token: missingId }),
      (err) => /Unauthorized/i.test(err.message)
    );
  });
});

test("authenticates valid JWT, delivers own notifications, and blocks room impersonation", async () => {
  await withSocketServer(async ({ url }) => {
    const tokenA = signToken({ id: "user-A", email: "a@example.com" });
    const tokenB = signToken({ id: "user-B", email: "b@example.com" });

    const clientA = await connectClient(url, { token: tokenA });
    const clientB = await connectClient(url, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });

    try {
      // 1. User A cannot join User B's room via joinUserRoom
      const socketErrPromise = new Promise((resolve) => {
        clientA.once("socketError", resolve);
      });
      const ackImpersonate = await new Promise((resolve) => {
        clientA.emit("joinUserRoom", "user-B", resolve);
      });
      const socketErr = await socketErrPromise;

      assert.equal(ackImpersonate.ok, false);
      assert.equal(ackImpersonate.code, "FORBIDDEN_ROOM");
      assert.equal(socketErr.code, "FORBIDDEN_ROOM");

      // 2. User A cannot bypass via legacy joinRoom("user:user-B")
      const ackBypass = await new Promise((resolve) => {
        clientA.emit("joinRoom", "user:user-B", resolve);
      });
      assert.equal(ackBypass.ok, false);

      // 3. User A CAN join own room (and is already joined via JWT)
      const ackOwn = await new Promise((resolve) => {
        clientA.emit("joinUserRoom", "user-A", resolve);
      });
      assert.equal(ackOwn.ok, true);
      assert.equal(ackOwn.room, "user:user-A");

      // 4. Notification emitted to user-B goes ONLY to clientB, never clientA
      let clientAReceivedB = false;
      clientA.on("notification", (payload) => {
        if (payload?.eventId === "secret-for-B") {
          clientAReceivedB = true;
        }
      });

      const bNotifPromise = new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("Timeout waiting for B")), 3000);
        clientB.on("notification", (payload) => {
          if (payload?.eventId === "secret-for-B") {
            clearTimeout(t);
            resolve(payload);
          }
        });
      });

      emitToUser("user-B", "notification", {
        type: "ai_match",
        eventId: "secret-for-B",
        message: "Private match for B",
      });

      const receivedByB = await bNotifPromise;
      await new Promise((r) => setTimeout(r, 150));

      assert.equal(receivedByB.eventId, "secret-for-B");
      assert.equal(clientAReceivedB, false);
    } finally {
      clientA.disconnect();
      clientB.disconnect();
    }
  });
});

test("preserves legacy chat joinRoom, sendMessage, and receiveMessage behavior", async () => {
  await withSocketServer(async ({ url }) => {
    const client1 = await connectClient(url, {
      token: signToken({ id: "chat-u1" }),
    });
    const client2 = await connectClient(url, {
      token: signToken({ id: "chat-u2" }),
    });

    try {
      await Promise.all([
        new Promise((res) => client1.emit("joinRoom", "chat-room-42", res)),
        new Promise((res) => client2.emit("joinRoom", "chat-room-42", res)),
      ]);

      const msgPromise = new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("Chat message timeout")), 3000);
        client2.once("receiveMessage", (msg) => {
          clearTimeout(t);
          resolve(msg);
        });
      });

      client1.emit("sendMessage", {
        roomId: "chat-room-42",
        message: { sender: "chat-u1", text: "Is this your wallet?" },
      });

      const received = await msgPromise;
      assert.equal(received.sender, "chat-u1");
      assert.equal(received.text, "Is this your wallet?");
    } finally {
      client1.disconnect();
      client2.disconnect();
    }
  });
});
