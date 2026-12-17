// backend/routes/auth.js - Cadastro e login
const express = require('express');
const bcrypt = require('bcrypt');
const { get, run } = require('../db');
const { signToken } = require('../middleware/auth');

const router = express.Router();

// Hash descartável: login de usuário inexistente roda o mesmo bcrypt,
// para o tempo de resposta não denunciar quais usuários existem.
const HASH_DESCARTAVEL = '$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy';

// Freio por conta (além do freio por IP): falhas repetidas na mesma conta
// ganham atraso e, no extremo, uma pausa — mesmo trocando de IP.
const JANELA_FALHAS_MS = 60 * 60 * 1000;
const falhasPorConta = new Map();

function registrarFalha(chave) {
  const agora = Date.now();
  const lista = (falhasPorConta.get(chave) || []).filter((t) => agora - t < JANELA_FALHAS_MS);
  lista.push(agora);
  falhasPorConta.set(chave, lista);
  return lista.length;
}

function falhasRecentes(chave) {
  const agora = Date.now();
  return (falhasPorConta.get(chave) || []).filter((t) => agora - t < JANELA_FALHAS_MS).length;
}

const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

router.post('/register', async (req, res) => {
  const { username, password } = req.body || {};

  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios' });
  }
  const nome = username.trim();
  if (!/^[a-zA-Z0-9_.@-]{3,30}$/.test(nome)) {
    return res.status(400).json({ error: 'Usuário deve ter de 3 a 30 caracteres: letras, números, ponto, hífen ou @.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres' });
  }

  try {
    // Caixa não diferencia usuário: "Cauani" e "cauani" são a mesma conta.
    const existing = await get('SELECT id FROM users WHERE username = ? COLLATE NOCASE', [nome]);
    if (existing) {
      return res.status(409).json({ error: 'Este usuário já existe' });
    }

    const hash = await bcrypt.hash(password, 10);
    const { lastID } = await run('INSERT INTO users (username, password) VALUES (?, ?)', [nome, hash]);

    const user = { id: lastID, username: nome, nome_exibicao: '' };
    return res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    console.error('Erro no cadastro:', err.message);
    return res.status(500).json({ error: 'Erro interno ao cadastrar' });
  }
});

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};

  if (typeof username !== 'string' || typeof password !== 'string' || !username || !password) {
    return res.status(400).json({ error: 'Usuário e senha são obrigatórios' });
  }
  const nome = username.trim();
  const chaveConta = nome.toLowerCase();

  // Conta sob ataque: pausa curta em vez de tentativas infinitas.
  if (falhasRecentes(chaveConta) >= 30) {
    return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' });
  }

  try {
    const user = await get('SELECT * FROM users WHERE username = ? COLLATE NOCASE', [nome]);
    const ok = await bcrypt.compare(password, user ? user.password : HASH_DESCARTAVEL);
    if (!user || !ok) {
      const total = registrarFalha(chaveConta);
      if (total >= 10) await esperar(2000); // atraso progressivo encarece o ataque
      return res.status(401).json({ error: 'Usuário ou senha incorretos' });
    }

    falhasPorConta.delete(chaveConta);
    const publicUser = { id: user.id, username: user.username, nome_exibicao: user.nome_exibicao || '' };
    return res.json({ token: signToken(publicUser), user: publicUser });
  } catch (err) {
    console.error('Erro no login:', err.message);
    return res.status(500).json({ error: 'Erro interno ao fazer login' });
  }
});

module.exports = router;
