// backend/routes/rooms.js - Salas e histórico de mensagens
const express = require('express');
const { get, all } = require('../db');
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

module.exports = router;
