// backend/socket.js - Tempo real: salas, mensagens, presença e "digitando..."
const { Server } = require('socket.io');
const fs = require('fs');
const path = require('path');
const { get, run, all } = require('./db');
const { verifyToken } = require('./middleware/auth');
const { FIGURINHAS, EMOJIS_REACAO } = require('./constantes');
const { notificarNovaMensagem } = require('./push');

const MAX_MESSAGE_LENGTH = 1000;
const AUDIO_URL_RE = /^\/audio\/[a-f0-9]{32}\.(webm|mp4|ogg|m4a|mp3)$/;
const UPLOADS_DIR = path.join(__dirname, 'uploads');

// Monta a mensagem no formato que o frontend consome (com citação e reações)
async function montarMensagem(id) {
  const row = await get(
    `SELECT m.id, m.room_id, m.user_id, u.username, u.nome_exibicao, m.content, m.tipo,
            m.sticker_id, m.audio_url, m.audio_duracao, m.reply_to_id, m.created_at,
            ru.username AS reply_username, ru.nome_exibicao AS reply_nome_exibicao, rm.content AS reply_content, rm.tipo AS reply_tipo
     FROM messages m
     JOIN users u ON u.id = m.user_id
     LEFT JOIN messages rm ON rm.id = m.reply_to_id
     LEFT JOIN users ru ON ru.id = rm.user_id
     WHERE m.id = ?`,
    [id],
  );
  if (!row) return null;
  const reacoes = await all(
    'SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at',
    [id],
  );
  return {
    id: row.id,
    room_id: row.room_id,
    user_id: row.user_id,
    username: row.username,
    nome_exibicao: row.nome_exibicao || '',
    content: row.content,
    tipo: row.tipo || 'texto',
    sticker_id: row.sticker_id,
    audio_url: row.audio_url,
    audio_duracao: row.audio_duracao,
    created_at: row.created_at,
    reply_to: row.reply_to_id
      ? {
          id: row.reply_to_id,
          username: row.reply_username,
          nome_exibicao: row.reply_nome_exibicao || '',
          trecho: row.reply_tipo === 'figurinha'
            ? 'Figurinha'
            : row.reply_tipo === 'audio'
              ? 'Mensagem de voz'
              : String(row.reply_content || '').slice(0, 80),
        }
      : null,
    reactions: agruparReacoes(reacoes),
  };
}

function agruparReacoes(linhas) {
  const mapa = new Map();
  linhas.forEach(({ emoji, user_id }) => {
    if (!mapa.has(emoji)) mapa.set(emoji, []);
    mapa.get(emoji).push(user_id);
  });
  return [...mapa.entries()].map(([emoji, users]) => ({ emoji, count: users.length, users }));
}

// Presença: roomId -> Map(userId -> { username, sockets: Set<socketId> })
// Um usuário pode ter várias abas abertas; ele só sai da lista quando a última fecha.
const presence = new Map();

// Conexões globais: userId -> Set<socketId> (independente da sala).
// É o que decide quem está "no app" e não precisa de push.
const connectedUsers = new Map();

function registrarConexao(userId, socketId) {
  if (!connectedUsers.has(userId)) connectedUsers.set(userId, new Set());
  connectedUsers.get(userId).add(socketId);
}

function removerConexao(userId, socketId) {
  const sockets = connectedUsers.get(userId);
  if (!sockets) return;
  sockets.delete(socketId);
  if (sockets.size === 0) connectedUsers.delete(userId);
}

function roomKey(roomId) {
  return `room:${roomId}`;
}

function onlineUsers(roomId) {
  const users = presence.get(roomId);
  if (!users) return [];
  return [...users.entries()].map(([id, info]) => ({ id, username: info.username, nome_exibicao: info.nome_exibicao || '' }));
}

function addPresence(roomId, user, socketId) {
  if (!presence.has(roomId)) presence.set(roomId, new Map());
  const users = presence.get(roomId);
  if (!users.has(user.id)) {
    users.set(user.id, { username: user.username, nome_exibicao: user.nome_exibicao || '', sockets: new Set() });
  } else if (user.nome_exibicao) {
    users.get(user.id).nome_exibicao = user.nome_exibicao;
  }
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
  io.use(async (socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    if (!token) return next(new Error('Token não fornecido'));
    try {
      socket.user = verifyToken(token);
      // Nome de exibição vem do banco (o token só carrega username)
      const row = await get('SELECT nome_exibicao FROM users WHERE id = ?', [socket.user.id]).catch(() => null);
      socket.user.nome_exibicao = row?.nome_exibicao || '';
      return next();
    } catch {
      return next(new Error('Token inválido ou expirado'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.user;
    registrarConexao(user.id, socket.id);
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

    // message:send { content, tipo, stickerId, audioUrl, audioDuracao, replyToId }
    // tipos: texto (padrão), figurinha (pacote fechado), audio (upload prévio)
    socket.on('message:send', async (payload = {}, ack) => {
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

      const tipo = ['texto', 'figurinha', 'audio'].includes(payload.tipo) ? payload.tipo : 'texto';
      let text = '';
      let stickerId = null;
      let audioUrl = null;
      let audioDuracao = null;

      if (tipo === 'texto') {
        text = typeof payload.content === 'string' ? payload.content.trim() : '';
        if (!text) {
          if (ack) ack({ error: 'A mensagem não pode estar vazia' });
          return;
        }
        if (text.length > MAX_MESSAGE_LENGTH) {
          if (ack) ack({ error: `A mensagem pode ter no máximo ${MAX_MESSAGE_LENGTH} caracteres` });
          return;
        }
      } else if (tipo === 'figurinha') {
        stickerId = String(payload.stickerId || '');
        if (!FIGURINHAS.includes(stickerId)) {
          if (ack) ack({ error: 'Figurinha inválida' });
          return;
        }
      } else {
        audioUrl = String(payload.audioUrl || '');
        audioDuracao = Math.round(Number(payload.audioDuracao) || 0);
        const arquivo = AUDIO_URL_RE.test(audioUrl)
          ? path.join(UPLOADS_DIR, path.basename(audioUrl))
          : null;
        if (!arquivo || !fs.existsSync(arquivo) || audioDuracao < 1 || audioDuracao > 60) {
          if (ack) ack({ error: 'Áudio inválido' });
          return;
        }
      }

      try {
        // Resposta citada: a mensagem citada precisa existir na mesma sala
        let replyToId = null;
        if (payload.replyToId != null) {
          const citada = await get(
            'SELECT id FROM messages WHERE id = ? AND room_id = ?',
            [Number(payload.replyToId), currentRoomId],
          );
          if (!citada) {
            if (ack) ack({ error: 'Mensagem citada não encontrada nesta sala' });
            return;
          }
          replyToId = citada.id;
        }

        const { lastID } = await run(
          `INSERT INTO messages (room_id, user_id, content, tipo, sticker_id, audio_url, audio_duracao, reply_to_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [currentRoomId, user.id, text, tipo, stickerId, audioUrl, audioDuracao, replyToId],
        );

        const message = await montarMensagem(lastID);
        io.to(roomKey(currentRoomId)).emit('message:new', message);
        if (ack) ack({ ok: true, message });

        // Push para quem assinou e está offline (não bloqueia o envio).
        const salaId = currentRoomId;
        get('SELECT slug FROM rooms WHERE id = ?', [salaId])
          .then((sala) => notificarNovaMensagem(
            message,
            sala?.slug || 'geral',
            new Set(connectedUsers.keys()),
          ))
          .catch((err) => console.error('Erro ao notificar push:', err.message));
      } catch (err) {
        console.error('Erro ao enviar mensagem:', err.message);
        if (ack) ack({ error: 'Erro interno ao enviar mensagem' });
      }
    });

    // reaction:toggle { messageId, emoji } -> adiciona ou remove a reação
    socket.on('reaction:toggle', async ({ messageId, emoji } = {}, ack) => {
      if (currentRoomId === null) {
        if (ack) ack({ error: 'Entre em uma sala antes de reagir' });
        return;
      }
      if (!EMOJIS_REACAO.includes(emoji)) {
        if (ack) ack({ error: 'Reação inválida' });
        return;
      }
      try {
        const alvo = await get(
          'SELECT id FROM messages WHERE id = ? AND room_id = ?',
          [Number(messageId), currentRoomId],
        );
        if (!alvo) {
          if (ack) ack({ error: 'Mensagem não encontrada nesta sala' });
          return;
        }
        const existente = await get(
          'SELECT 1 AS x FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
          [alvo.id, user.id, emoji],
        );
        if (existente) {
          await run(
            'DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
            [alvo.id, user.id, emoji],
          );
        } else {
          await run(
            'INSERT INTO reactions (message_id, user_id, emoji) VALUES (?, ?, ?)',
            [alvo.id, user.id, emoji],
          );
        }
        const linhas = await all(
          'SELECT emoji, user_id FROM reactions WHERE message_id = ? ORDER BY created_at',
          [alvo.id],
        );
        const update = { messageId: alvo.id, reactions: agruparReacoes(linhas) };
        io.to(roomKey(currentRoomId)).emit('reaction:update', update);
        if (ack) ack({ ok: true, ...update });
      } catch (err) {
        console.error('Erro ao reagir:', err.message);
        if (ack) ack({ error: 'Erro interno ao reagir' });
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

    socket.on('disconnect', () => {
      removerConexao(user.id, socket.id);
      leaveCurrentRoom();
    });
  });

  return io;
}

module.exports = { setupSocket, montarMensagem, agruparReacoes };
