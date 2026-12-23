// backend/routes/auth.js - Cadastro e login
const express = require('express');
const bcrypt = require('bcrypt');
const { get, run } = require('../db');
const { signToken, requireAuth } = require('../middleware/auth');
const { handlePublico } = require('../handle');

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
  // Username aparece no perfil e nas mensagens: e-mail aqui vira e-mail
  // público. Cadastro novo não aceita "@".
  if (nome.includes('@')) {
    return res.status(400).json({ error: 'Não use seu e-mail como usuário: esse nome aparece no seu perfil. Escolhe um nome sem @.' });
  }
  if (!/^[a-zA-Z0-9_.-]{3,30}$/.test(nome)) {
    return res.status(400).json({ error: 'Usuário deve ter de 3 a 30 caracteres: letras, números, ponto ou hífen.' });
  }
  if (password.length < 6) {
    return res.status(400).json({ error: 'A senha precisa ter pelo menos 6 caracteres' });
  }

  try {
    // Caixa não diferencia usuário: "Cauani" e "cauani" são a mesma conta.
    // O nome também não pode ser o handle público de uma conta antiga
    // cadastrada com e-mail (ex.: "ana" x "ana@exemplo.com"): os dois
    // apareceriam como @ana.
    const existing = await get(
      `SELECT id FROM users
       WHERE username = ? COLLATE NOCASE
          OR (instr(username, '@') > 0 AND substr(username, 1, instr(username, '@') - 1) = ? COLLATE NOCASE)`,
      [nome, nome],
    );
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
    // Conta antiga pode ter e-mail como username: o login aceita o
    // e-mail, mas a sessão só carrega o handle público.
    const publicUser = { id: user.id, username: handlePublico(user.username), nome_exibicao: user.nome_exibicao || '' };
    const token = signToken({ ...publicUser, token_version: user.token_version || 0 });
    return res.json({ token, user: publicUser });
  } catch (err) {
    console.error('Erro no login:', err.message);
    return res.status(500).json({ error: 'Erro interno ao fazer login' });
  }
});

// Logout de verdade: incrementa a versão da sessão no servidor, então o
// token usado aqui (e qualquer cópia dele) para de valer na hora, em vez
// de seguir válido até expirar. Sai de todos os aparelhos da conta.
router.post('/logout', requireAuth, async (req, res) => {
  try {
    await run('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [req.user.id]);
    return res.json({ ok: true });
  } catch (err) {
    console.error('Erro no logout:', err.message);
    return res.status(500).json({ error: 'Erro interno ao sair' });
  }
});

module.exports = router;
