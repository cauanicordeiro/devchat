// backend/socket.js - Tempo real: salas, mensagens, presença e "digitando..."
const { Server } = require('socket.io');
const { get, run } = require('./db');
const { verifyToken } = require('./middleware/auth');

const MAX_MESSAGE_LENGTH = 1000;

// Presença: roomId -> Map(userId -> { username, sockets: Set<socketId> })
// Um usuário pode ter várias abas abertas; ele só sai da lista quando a última fecha.
const presence = new Map();

function roomKey(roomId) {
  return `room:${roomId}`;
}

function onlineUsers(roomId) {
  const users = presence.get(roomId);
  if (!users) return [];
  return [...users.entries()].map(([id, info]) => ({ id, username: info.username }));
}

function addPresence(roomId, user, socketId) {
  if (!presence.has(roomId)) presence.set(roomId, new Map());
  const users = presence.get(roomId);
  if (!users.has(user.id)) users.set(user.id, { username: user.username, sockets: new Set() });
  users.get(user.id).sockets.add(socketId);
}

function removePresence(roomId, user, socketId) {
  const users = presence.get(roomId);
  if (!users || !users.has(user.id)) return;
  users.get(user.id).sockets.delete(socketId);
  if (users.get(user.id).sockets.size === 0) users.delete(user.id);
  if (users.size === 0) presence.delete(roomId);
}

function setupSocket(httpServer, corsOrigin) {
  const io = new Server(httpServer, {
    cors: { origin: corsOrigin, credentials: true },
  });

  // Autenticação no handshake: o cliente envia o JWT em socket.handshake.auth.token
  io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('Token não fornecido'));
    try {
      socket.user = verifyToken(token);
      return next();
    } catch {
      return next(new Error('Token inválido ou expirado'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    let currentRoomId = null;

    const emitPresence = (roomId) => {
      io.to(roomKey(roomId)).emit('presence:update', { roomId, users: onlineUsers(roomId) });
    };

    const leaveCurrentRoom = () => {
      if (currentRoomId === null) return;
      socket.leave(roomKey(currentRoomId));
      removePresence(currentRoomId, user, socket.id);
      emitPresence(currentRoomId);
      currentRoomId = null;
    };

    // room:join { roomId } -> entra na sala e recebe a presença atual
    socket.on('room:join', async ({ roomId } = {}, ack) => {
      const id = Number(roomId);
      if (!Number.isInteger(id)) {
        if (ack) ack({ error: 'Sala inválida' });
        return;
      }

      try {
        const room = await get('SELECT id FROM rooms WHERE id = ?', [id]);
        if (!room) {
          if (ack) ack({ error: 'Sala não encontrada' });
          return;
        }

        leaveCurrentRoom();
        currentRoomId = id;
        socket.join(roomKey(id));
        addPresence(id, user, socket.id);
        emitPresence(id);
        if (ack) ack({ ok: true, roomId: id, users: onlineUsers(id) });
      } catch (err) {
        console.error('Erro ao entrar na sala:', err.message);
        if (ack) ack({ error: 'Erro interno ao entrar na sala' });
      }
    });

    // room:leave -> sai da sala atual
    socket.on('room:leave', () => leaveCurrentRoom());

    // Blindagem anti-flood: janela deslizante por conexão
    const enviosRecentes = [];
    let violacoesFlood = 0;

    // message:send { content } -> persiste e distribui para a sala
    socket.on('message:send', async ({ content } = {}, ack) => {
      const agora = Date.now();
      while (enviosRecentes.length && agora - enviosRecentes[0] > 5000) enviosRecentes.shift();
      if (enviosRecentes.length >= 5) {
        violacoesFlood += 1;
        if (ack) ack({ error: 'Calma aí: muitas mensagens em pouco tempo. Aguarde alguns segundos.' });
        if (violacoesFlood >= 3) socket.disconnect(true);
        return;
      }
      enviosRecentes.push(agora);
      if (currentRoomId === null) {
        if (ack) ack({ error: 'Entre em uma sala antes de enviar mensagens' });
        return;
      }

      const text = typeof content === 'string' ? content.trim() : '';
      if (!text) {
        if (ack) ack({ error: 'A mensagem não pode estar vazia' });
        return;
      }
      if (text.length > MAX_MESSAGE_LENGTH) {
        if (ack) ack({ error: `A mensagem pode ter no máximo ${MAX_MESSAGE_LENGTH} caracteres` });
        return;
      }

      try {
        const { lastID } = await run(
          'INSERT INTO messages (room_id, user_id, content) VALUES (?, ?, ?)',
          [currentRoomId, user.id, text],
        );

        const message = await get(
          `SELECT m.id, m.room_id, m.user_id, u.username, m.content, m.created_at
           FROM messages m JOIN users u ON u.id = m.user_id
           WHERE m.id = ?`,
          [lastID],
        );

        io.to(roomKey(currentRoomId)).emit('message:new', message);
        if (ack) ack({ ok: true, message });
      } catch (err) {
        console.error('Erro ao enviar mensagem:', err.message);
        if (ack) ack({ error: 'Erro interno ao enviar mensagem' });
      }
    });

    // typing:start / typing:stop -> indicador "digitando..." para os outros da sala
    socket.on('typing:start', () => {
      if (currentRoomId === null) return;
      socket.to(roomKey(currentRoomId)).emit('typing:update', {
        roomId: currentRoomId,
        user: { id: user.id, username: user.username },
        typing: true,
      });
    });

    socket.on('typing:stop', () => {
      if (currentRoomId === null) return;
      socket.to(roomKey(currentRoomId)).emit('typing:update', {
        roomId: currentRoomId,
        user: { id: user.id, username: user.username },
        typing: false,
      });
    });

    socket.on('disconnect', () => leaveCurrentRoom());
  });

  return io;
}

module.exports = { setupSocket };
