// backend/routes/perfil.js - Perfil do usuário (bio, stacks, LinkedIn, avatar)
const express = require('express');
const { get, run } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { handlePublico } = require('../handle');

const router = express.Router();

// Avatar sem upload: emoji de uma lista fechada (ou vazio = iniciais)
const AVATARES = ['🦊', '🐱', '🐶', '🦉', '🐙', '🚀', '⚡', '🔥', '💻', '☕', '🌙', '⭐', '🎧', '🐸', '🦄', '🤖'];

function limparStacks(valor) {
  return String(valor || '')
    .split(',')
    .map((s) => s.trim().slice(0, 24))
    .filter(Boolean)
    .slice(0, 8)
    .join(', ');
}

function linkedinValido(valor) {
  const texto = String(valor || '').trim();
  if (!texto) return '';
  try {
    const url = new URL(texto.startsWith('http') ? texto : `https://${texto}`);
    if (!/(^|\.)linkedin\.com$/.test(url.hostname)) return null;
    return url.href.slice(0, 200);
  } catch {
    return null;
  }
}

function perfilPublico(row) {
  return {
    id: row.id,
    // Só o handle sai daqui: conta antiga com e-mail como username
    // não expõe o e-mail no perfil.
    username: handlePublico(row.username),
    nome_exibicao: row.nome_exibicao || '',
    bio: row.bio || '',
    stacks: (row.stacks || '').split(',').map((s) => s.trim()).filter(Boolean),
    linkedin: row.linkedin || '',
    avatar_emoji: row.avatar_emoji || '',
    created_at: row.created_at,
  };
}

// GET /perfil/:username - perfil público de um usuário.
// Aceita o handle público; contas antigas com e-mail como username são
// achadas pela parte antes do "@" (o e-mail inteiro nunca precisa circular).
router.get('/:username', requireAuth, async (req, res) => {
  try {
    const buscado = String(req.params.username || '');
    const handle = handlePublico(buscado);
    const row = await get(
      `SELECT id, username, nome_exibicao, bio, stacks, linkedin, avatar_emoji, created_at FROM users
       WHERE username = ? COLLATE NOCASE
          OR (instr(username, '@') > 0 AND substr(username, 1, instr(username, '@') - 1) = ? COLLATE NOCASE)
       ORDER BY (username = ? COLLATE NOCASE) DESC, id ASC
       LIMIT 1`,
      [buscado, handle, buscado],
    );
    if (!row) {
      return res.status(404).json({ error: 'Usuário não encontrado' });
    }
    return res.json(perfilPublico(row));
  } catch (err) {
    console.error('Erro ao buscar perfil:', err.message);
    return res.status(500).json({ error: 'Erro interno ao buscar perfil' });
  }
});

// Caracteres de controle e de direção de texto só servem para disfarçar texto.
function limparTexto(texto) {
  return texto.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g, '');
}

// PUT /perfil - atualiza o próprio perfil
router.put('/', requireAuth, async (req, res) => {
  const nomeExibicao = limparTexto(String(req.body?.nome_exibicao || '')).replace(/\s+/g, ' ').trim().slice(0, 40);
  const bio = limparTexto(String(req.body?.bio || '')).trim().slice(0, 240);
  const stacks = limparStacks(req.body?.stacks);
  const linkedin = linkedinValido(req.body?.linkedin);
  const avatar = String(req.body?.avatar_emoji || '').trim();

  if (linkedin === null) {
    return res.status(400).json({ error: 'O link precisa ser do LinkedIn (linkedin.com)' });
  }
  if (avatar && !AVATARES.includes(avatar)) {
    return res.status(400).json({ error: 'Avatar inválido' });
  }

  try {
    // Nome de exibição não pode copiar o @ de outra pessoa (impersonação),
    // nem o handle público de uma conta antiga cadastrada com e-mail.
    if (nomeExibicao) {
      const dono = await get(
        `SELECT id FROM users
         WHERE id != ?
           AND (username = ? COLLATE NOCASE
             OR (instr(username, '@') > 0 AND substr(username, 1, instr(username, '@') - 1) = ? COLLATE NOCASE))`,
        [req.user.id, nomeExibicao, nomeExibicao],
      );
      if (dono) {
        return res.status(400).json({ error: 'Esse nome de exibição é o @ de outra pessoa. Escolhe outro.' });
      }
    }

    await run(
      'UPDATE users SET nome_exibicao = ?, bio = ?, stacks = ?, linkedin = ?, avatar_emoji = ? WHERE id = ?',
      [nomeExibicao, bio, stacks, linkedin, avatar, req.user.id],
    );
    const row = await get(
      'SELECT id, username, nome_exibicao, bio, stacks, linkedin, avatar_emoji, created_at FROM users WHERE id = ?',
      [req.user.id],
    );
    return res.json(perfilPublico(row));
  } catch (err) {
    console.error('Erro ao atualizar perfil:', err.message);
    return res.status(500).json({ error: 'Erro interno ao atualizar perfil' });
  }
});

module.exports = router;
