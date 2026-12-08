import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { io as ioClient } from "../../frontend/node_modules/socket.io-client/build/esm/index.js";
import {
  attachSocketHandlers,
  emitToUser,
  setSocketServer,
  verifyChatMembership,
} from "../services/socketService.js";

function signToken(payload, opts = {}) {
  return jwt.sign(payload, process.env.JWT_SECRET || "defaultSecret", opts);
}

async function withSocketServer(fn, options = {}) {
  const httpServer = createServer();
  const io = new Server(httpServer, {
    path: "/socket.io/",
    transports: ["polling", "websocket"],
  });
  setSocketServer(io);
  attachSocketHandlers(io, options);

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

test("verifyChatMembership safely rejects invalid ObjectIds and queries Chat.exists for valid IDs", async () => {
  let existsCalled = false;
  const mockChatModel = {
    async exists(query) {
      existsCalled = true;
      return query._id === validRoom && query.members === validUser
        ? { _id: validRoom }
        : null;
    },
  };

  const validRoom = new mongoose.Types.ObjectId().toString();
  const validUser = new mongoose.Types.ObjectId().toString();
  const otherUser = new mongoose.Types.ObjectId().toString();

  // Invalid ObjectIds must return false without querying DB or crashing
  assert.equal(
    await verifyChatMembership("not-an-objectid", validUser, mockChatModel),
    false
  );
  assert.equal(
    await verifyChatMembership(validRoom, "bad-user-id", mockChatModel),
    false
  );
  assert.equal(
    await verifyChatMembership("user:123", validUser, mockChatModel),
    false
  );
  assert.equal(existsCalled, false);

  // Valid member returns true; non-member returns false
  assert.equal(
    await verifyChatMembership(validRoom, validUser, mockChatModel),
    true
  );
  assert.equal(existsCalled, true);
  assert.equal(
    await verifyChatMembership(validRoom, otherUser, mockChatModel),
    false
  );

  // Fails closed on DB error
  const failingModel = {
    async exists() {
      throw new Error("DB unreachable");
    },
  };
  assert.equal(
    await verifyChatMembership(validRoom, validUser, failingModel),
    false
  );
});

test("rejects unauthenticated, invalid, expired, and missing-id Socket.IO connections", async () => {
  await withSocketServer(async ({ url }) => {
    await assert.rejects(
      () => connectClient(url),
      (err) => /Unauthorized/i.test(err.message)
    );

    const badSig = jwt.sign({ id: "u1" }, "wrong-secret");
    await assert.rejects(
      () => connectClient(url, { token: badSig }),
      (err) => /Unauthorized/i.test(err.message)
    );

    const expired = signToken({ id: "u1" }, { expiresIn: "-10s" });
    await assert.rejects(
      () => connectClient(url, { token: expired }),
      (err) => /Unauthorized/i.test(err.message)
    );

    const missingId = signToken({ email: "no-id@example.com" });
    await assert.rejects(
      () => connectClient(url, { token: missingId }),
      (err) => /Unauthorized/i.test(err.message)
    );
  });
});

test("authenticates valid JWT, delivers own notifications, and blocks room impersonation", async () => {
  const userA = new mongoose.Types.ObjectId().toString();
  const userB = new mongoose.Types.ObjectId().toString();

  await withSocketServer(
    async ({ url }) => {
      const tokenA = signToken({ id: userA, email: "a@example.com" });
      const tokenB = signToken({ id: userB, email: "b@example.com" });

      const clientA = await connectClient(url, { token: tokenA });
      const clientB = await connectClient(url, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });

      try {
        const socketErrPromise = new Promise((resolve) => {
          clientA.once("socketError", resolve);
        });
        const ackImpersonate = await new Promise((resolve) => {
          clientA.emit("joinUserRoom", userB, resolve);
        });
        const socketErr = await socketErrPromise;

        assert.equal(ackImpersonate.ok, false);
        assert.equal(ackImpersonate.code, "FORBIDDEN_ROOM");
        assert.equal(socketErr.code, "FORBIDDEN_ROOM");

        const ackBypass = await new Promise((resolve) => {
          clientA.emit("joinRoom", `user:${userB}`, resolve);
        });
        assert.equal(ackBypass.ok, false);
        assert.equal(ackBypass.code, "INVALID_ROOM");

        const ackOwn = await new Promise((resolve) => {
          clientA.emit("joinUserRoom", userA, resolve);
        });
        assert.equal(ackOwn.ok, true);
        assert.equal(ackOwn.room, `user:${userA}`);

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

        emitToUser(userB, "notification", {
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
    },
    { verifyChatMembership: async () => false }
  );
});

test("enforces Chat.members authorization on joinRoom and sendMessage while preserving receiveMessage format", async () => {
  const room1 = new mongoose.Types.ObjectId().toString();
  const member1 = new mongoose.Types.ObjectId().toString();
  const member2 = new mongoose.Types.ObjectId().toString();
  const outsider = new mongoose.Types.ObjectId().toString();

  const chatMembers = new Map([[room1, new Set([member1, member2])]]);

  await withSocketServer(
    async ({ url }) => {
      const c1 = await connectClient(url, { token: signToken({ id: member1 }) });
      const c2 = await connectClient(url, { token: signToken({ id: member2 }) });
      const cOut = await connectClient(url, { token: signToken({ id: outsider }) });

      try {
        // 1. Authorized members join room1
        const [join1, join2] = await Promise.all([
          new Promise((res) => c1.emit("joinRoom", room1, res)),
          new Promise((res) => c2.emit("joinRoom", room1, res)),
        ]);
        assert.deepEqual(join1, { ok: true, room: room1 });
        assert.deepEqual(join2, { ok: true, room: room1 });

        // 2. Unauthorized outsider cannot join room1
        const outsiderErrPromise = new Promise((res) =>
          cOut.once("socketError", res)
        );
        const joinOut = await new Promise((res) =>
          cOut.emit("joinRoom", room1, res)
        );
        const outsiderErr = await outsiderErrPromise;
        assert.equal(joinOut.ok, false);
        assert.equal(joinOut.code, "FORBIDDEN_ROOM");
        assert.equal(outsiderErr.code, "FORBIDDEN_ROOM");

        // 3. Invalid roomId fails safely without crashing
        const badJoin = await new Promise((res) =>
          c1.emit("joinRoom", "not-a-valid-object-id", res)
        );
        assert.equal(badJoin.ok, false);
        assert.equal(badJoin.code, "FORBIDDEN_ROOM");

        // 4. Unauthorized outsider cannot sendMessage to room1
        let c2ReceivedFromOutsider = false;
        c2.on("receiveMessage", (msg) => {
          if (msg?.text === "Intruder broadcast") {
            c2ReceivedFromOutsider = true;
          }
        });

        const sendOut = await new Promise((res) =>
          cOut.emit(
            "sendMessage",
            {
              roomId: room1,
              message: { sender: member1, text: "Intruder broadcast" },
            },
            res
          )
        );
        assert.equal(sendOut.ok, false);
        assert.equal(sendOut.code, "FORBIDDEN_ROOM");
        await new Promise((r) => setTimeout(r, 120));
        assert.equal(c2ReceivedFromOutsider, false);

        // 5. Invalid/empty message text is rejected
        const sendEmpty = await new Promise((res) =>
          c1.emit("sendMessage", { roomId: room1, message: { text: "   " } }, res)
        );
        assert.equal(sendEmpty.ok, false);
        assert.equal(sendEmpty.code, "INVALID_MESSAGE");

        // 6. Authorized member1 sends message -> member2 receives it, outsider does NOT,
        //    and spoofed sender field is overwritten with verified JWT userId
        let outsiderReceivedMemberMsg = false;
        cOut.on("receiveMessage", () => {
          outsiderReceivedMemberMsg = true;
        });

        const msgPromise = new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error("Chat message timeout")), 3000);
          c2.once("receiveMessage", (msg) => {
            clearTimeout(t);
            resolve(msg);
          });
        });

        const sendAck = await new Promise((res) =>
          c1.emit(
            "sendMessage",
            {
              roomId: room1,
              message: {
                sender: outsider, // attempt sender spoofing
                text: "Is this your wallet?",
                createdAt: "2026-12-08T12:00:00.000Z",
              },
            },
            res
          )
        );
        assert.equal(sendAck.ok, true);

        const received = await msgPromise;
        await new Promise((r) => setTimeout(r, 120));

        assert.equal(received.sender, member1);
        assert.equal(received.text, "Is this your wallet?");
        assert.equal(received.createdAt, "2026-12-08T12:00:00.000Z");
        assert.equal(outsiderReceivedMemberMsg, false);
      } finally {
        c1.disconnect();
        c2.disconnect();
        cOut.disconnect();
      }
    },
    {
      verifyChatMembership: async (rid, uid) => {
        if (!mongoose.Types.ObjectId.isValid(rid)) return false;
        return Boolean(chatMembers.get(rid)?.has(String(uid)));
      },
    }
  );
});
