// backend/routes/auth.js - Cadastro e login
const express = require('express');
const bcrypt = require('bcrypt');
const { get, run } = require('../db');
const { signToken } = require('../middleware/auth');

const router = express.Router();

router.post('/register', async (req, res) => {
  const { username, password } = req.body || {};

  if (!username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios' });
  }
  if (!/^[a-zA-Z0-9_.@-]{3,30}$/.test(username.trim())) {
    return res.status(400).json({ error: 'Usuário deve ter de 3 a 30 caracteres: letras, números, ponto, hífen ou @.' });
  }
  if (username.trim().length < 3) {
    return res.status(400).json({ error: 'O usuário precisa ter pelo menos 3 caracteres' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres' });
  }

  try {
    const existing = await get('SELECT id FROM users WHERE username = ?', [username.trim()]);
    if (existing) {
      return res.status(409).json({ error: 'Este usuário já existe' });
    }

    const hash = await bcrypt.hash(password, 10);
    const { lastID } = await run('INSERT INTO users (username, password) VALUES (?, ?)', [username.trim(), hash]);

    const user = { id: lastID, username: username.trim() };
    return res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    console.error('Erro no cadastro:', err.message);
    return res.status(500).json({ error: 'Erro interno ao cadastrar' });
  }
});

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};

  if (!username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios' });
  }

  try {
    const user = await get('SELECT * FROM users WHERE username = ?', [username.trim()]);
    if (!user) {
      return res.status(401).json({ error: 'Usuário ou senha incorretos' });
    }

    const ok = await bcrypt.compare(password, user.password);
    if (!ok) {
      return res.status(401).json({ error: 'Usuário ou senha incorretos' });
    }

    const publicUser = { id: user.id, username: user.username };
    return res.json({ token: signToken(publicUser), user: publicUser });
  } catch (err) {
    console.error('Erro no login:', err.message);
    return res.status(500).json({ error: 'Erro interno ao fazer login' });
  }
});

module.exports = router;
