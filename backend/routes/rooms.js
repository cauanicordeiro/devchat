// backend/routes/rooms.js - Salas e histórico de mensagens
const express = require('express');
const { get, all, run } = require('../db');
const { requireAuth } = require('../middleware/auth');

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
      `SELECT m.id, m.room_id, m.user_id, u.username, m.content, m.created_at
       FROM messages m
       JOIN users u ON u.id = m.user_id
       WHERE m.room_id = ?
       ORDER BY m.id DESC
       LIMIT ?`,
      [roomId, HISTORY_LIMIT],
    );

    return res.json(rows.reverse());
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

// POST /rooms - qualquer pessoa logada pode criar uma sala para a comunidade
router.post('/', requireAuth, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim().slice(0, 120);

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

    const existente = await get('SELECT id FROM rooms WHERE slug = ?', [slug]);
    if (existente) {
      return res.status(409).json({ error: 'Já existe uma sala com esse nome.' });
    }

    const result = await run(
      'INSERT INTO rooms (slug, name, description) VALUES (?, ?, ?)',
      [slug, name, description || `Sala criada pela comunidade`],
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
