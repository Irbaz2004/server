const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const cors = require("cors");

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  pingTimeout: 60000,
  pingInterval: 25000,
});

// rooms: { roomId: { users: [{ id, name }], createdAt } }
const rooms = new Map();

function getRoom(roomId) {
  if (!rooms.has(roomId)) rooms.set(roomId, { users: [], createdAt: Date.now() });
  return rooms.get(roomId);
}

io.on("connection", (socket) => {
  console.log(`[+] ${socket.id} connected`);

  // ── JOIN ROOM ──────────────────────────────────────────────
  socket.on("join-room", ({ roomId, userName }) => {
    const room = getRoom(roomId);

    if (room.users.length >= 2) {
      socket.emit("room-full");
      return;
    }

    room.users.push({ id: socket.id, name: userName || "Guest" });
    socket.join(roomId);
    socket.data.roomId = roomId;
    socket.data.userName = userName || "Guest";

    console.log(`[Room:${roomId}] ${socket.data.userName} joined (${room.users.length}/2)`);

    if (room.users.length === 2) {
      const other = room.users.find((u) => u.id !== socket.id);
      // First user initiates
      io.to(other.id).emit("user-joined", { initiator: true, peerName: socket.data.userName });
      socket.emit("user-joined", { initiator: false, peerName: other.name });
    } else {
      socket.emit("waiting", { roomId });
    }
  });

  // ── WebRTC SIGNALING ───────────────────────────────────────
  socket.on("offer",         ({ offer, roomId })     => socket.to(roomId).emit("offer",         { offer }));
  socket.on("answer",        ({ answer, roomId })    => socket.to(roomId).emit("answer",        { answer }));
  socket.on("ice-candidate", ({ candidate, roomId }) => socket.to(roomId).emit("ice-candidate", { candidate }));

  // ── CHAT ──────────────────────────────────────────────────
  socket.on("chat-message", ({ roomId, text }) => {
    socket.to(roomId).emit("chat-message", {
      from: socket.data.userName,
      text,
      ts: Date.now(),
    });
  });

  // ── NETWORK STATS (relay back) ─────────────────────────────
  socket.on("network-stats", ({ roomId, stats }) => {
    socket.to(roomId).emit("peer-network-stats", { stats });
  });

  // ── DISCONNECT ────────────────────────────────────────────
  socket.on("disconnect", () => {
    const { roomId, userName } = socket.data;
    if (!roomId || !rooms.has(roomId)) return;

    const room = rooms.get(roomId);
    room.users = room.users.filter((u) => u.id !== socket.id);
    if (room.users.length === 0) rooms.delete(roomId);

    socket.to(roomId).emit("peer-disconnected", { name: userName });
    console.log(`[-] ${userName} left room ${roomId}`);
  });
});

// Health check
app.get("/health", (_, res) => res.json({ rooms: rooms.size, uptime: process.uptime() }));

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => console.log(`🚀 RuzixMeet server on http://localhost:${PORT}`));
