// backend/routes/rooms.js - Salas e histórico de mensagens
const express = require('express');
const { get, all, run } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { handlePublico } = require('../handle');

const router = express.Router();

const HISTORY_LIMIT = 50;

// GET /rooms - lista as salas temáticas
router.get('/', requireAuth, async (req, res) => {
  try {
    const rooms = await all('SELECT id, slug, name, description FROM rooms ORDER BY id');
    return res.json(rooms);
  } catch (err) {
    console.error('Erro ao listar salas:', err.message);
    return res.status(500).json({ error: 'Erro interno ao listar salas' });
  }
});

// GET /rooms/:id/messages - últimas mensagens da sala (ordem cronológica)
router.get('/:id/messages', requireAuth, async (req, res) => {
  const roomId = Number(req.params.id);
  if (!Number.isInteger(roomId)) {
    return res.status(400).json({ error: 'Sala inválida' });
  }

  try {
    const room = await get('SELECT id FROM rooms WHERE id = ?', [roomId]);
    if (!room) {
      return res.status(404).json({ error: 'Sala não encontrada' });
    }

    const rows = await all(
      `SELECT m.id, m.room_id, m.user_id, u.username, u.nome_exibicao, m.content, m.tipo,
              m.sticker_id, m.audio_url, m.audio_duracao, m.reply_to_id, m.created_at, m.edited_at,
              ru.username AS reply_username, ru.nome_exibicao AS reply_nome_exibicao, rm.content AS reply_content, rm.tipo AS reply_tipo
       FROM messages m
       JOIN users u ON u.id = m.user_id
       LEFT JOIN messages rm ON rm.id = m.reply_to_id
       LEFT JOIN users ru ON ru.id = rm.user_id
       WHERE m.room_id = ?
       ORDER BY m.id DESC
       LIMIT ?`,
      [roomId, HISTORY_LIMIT],
    );

    const mensagens = rows.reverse().map((row) => ({
      id: row.id,
      room_id: row.room_id,
      user_id: row.user_id,
      username: handlePublico(row.username),
      nome_exibicao: row.nome_exibicao || '',
      content: row.content,
      tipo: row.tipo || 'texto',
      sticker_id: row.sticker_id,
      audio_url: row.audio_url,
      audio_duracao: row.audio_duracao,
      created_at: row.created_at,
      edited_at: row.edited_at,
      reply_to: row.reply_to_id
        ? {
            id: row.reply_to_id,
            username: handlePublico(row.reply_username),
            nome_exibicao: row.reply_nome_exibicao || '',
            trecho: row.reply_tipo === 'figurinha'
              ? 'Figurinha'
              : row.reply_tipo === 'audio'
                ? 'Mensagem de voz'
                : String(row.reply_content || '').slice(0, 80),
          }
        : null,
      reactions: [],
    }));

    if (mensagens.length) {
      const ids = mensagens.map((m) => m.id);
      const reacoes = await all(
        `SELECT message_id, emoji, user_id FROM reactions
         WHERE message_id IN (${ids.map(() => '?').join(',')})
         ORDER BY created_at`,
        ids,
      );
      const porMensagem = new Map();
      reacoes.forEach((r) => {
        if (!porMensagem.has(r.message_id)) porMensagem.set(r.message_id, []);
        porMensagem.get(r.message_id).push(r);
      });
      mensagens.forEach((m) => {
        const linhas = porMensagem.get(m.id) || [];
        const mapa = new Map();
        linhas.forEach(({ emoji, user_id }) => {
          if (!mapa.has(emoji)) mapa.set(emoji, []);
          mapa.get(emoji).push(user_id);
        });
        m.reactions = [...mapa.entries()].map(([emoji, users]) => ({ emoji, count: users.length, users }));
      });
    }

    return res.json(mensagens);
  } catch (err) {
    console.error('Erro ao buscar mensagens:', err.message);
    return res.status(500).json({ error: 'Erro interno ao buscar mensagens' });
  }
});

function slugify(texto) {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
}

const MAX_ROOMS = 60;
const MAX_ROOMS_POR_USUARIO = 5;

// POST /rooms - qualquer pessoa logada pode criar uma sala para a comunidade
router.post('/', requireAuth, async (req, res) => {
  const limpar = (t) => t.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '');
  const name = limpar(String(req.body?.name || '')).trim();
  const description = limpar(String(req.body?.description || '')).trim().slice(0, 120);

  if (name.length < 3 || name.length > 30) {
    return res.status(400).json({ error: 'O nome da sala precisa ter entre 3 e 30 caracteres.' });
  }

  const slug = slugify(name);
  if (!slug) {
    return res.status(400).json({ error: 'Use letras ou números no nome da sala.' });
  }

  try {
    const total = await get('SELECT COUNT(*) AS n FROM rooms');
    if (total.n >= MAX_ROOMS) {
      return res.status(409).json({ error: 'O limite de salas foi atingido por enquanto.' });
    }

    // Teto por pessoa: ninguém sozinho enche o limite global.
    const minhas = await get('SELECT COUNT(*) AS n FROM rooms WHERE created_by = ?', [req.user.id]);
    if (minhas.n >= MAX_ROOMS_POR_USUARIO) {
      return res.status(409).json({ error: 'Você já criou salas demais por aqui. Usa uma das que já existem.' });
    }

    const existente = await get('SELECT id FROM rooms WHERE slug = ?', [slug]);
    if (existente) {
      return res.status(409).json({ error: 'Já existe uma sala com esse nome.' });
    }

    const result = await run(
      'INSERT INTO rooms (slug, name, description, created_by) VALUES (?, ?, ?, ?)',
      [slug, name, description || `Sala criada pela comunidade`, req.user.id],
    );

    const room = await get('SELECT id, slug, name, description FROM rooms WHERE id = ?', [result.lastID]);

    // Avisa todo mundo conectado: a sala nova aparece sem precisar atualizar a página
    req.app.get('io')?.emit('room:new', room);

    return res.status(201).json(room);
  } catch (err) {
    console.error('Erro ao criar sala:', err.message);
    return res.status(500).json({ error: 'Erro interno ao criar a sala' });
  }
});

module.exports = router;
