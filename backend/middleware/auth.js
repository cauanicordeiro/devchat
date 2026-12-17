// backend/middleware/auth.js - Verificação de JWT nas rotas REST
const jwt = require('jsonwebtoken');
const { get } = require('../db');

// Sem JWT_SECRET em produção o servidor não sobe: o segredo de
// desenvolvimento abaixo é público (repositório aberto) e só serve local.
const JWT_SECRET = process.env.JWT_SECRET || (() => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET não configurado: defina a variável de ambiente antes de subir o servidor.');
  }
  console.warn('JWT_SECRET ausente: usando segredo de desenvolvimento (só local).');
  return 'devchat-segredo-de-desenvolvimento';
})();

function signToken(user) {
  return jwt.sign({ id: user.id, username: user.username }, JWT_SECRET, { expiresIn: '7d' });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
}

// Middleware Express: exige header "Authorization: Bearer <token>"
// e confirma que o usuário do token ainda existe.
async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: 'Token não fornecido' });
  }

  try {
    const payload = verifyToken(token);
    const user = await get('SELECT id, username FROM users WHERE id = ?', [payload.id]);
    if (!user) {
      return res.status(401).json({ error: 'Token inválido ou expirado' });
    }
    req.user = { id: user.id, username: user.username };
    return next();
  } catch {
    return res.status(401).json({ error: 'Token inválido ou expirado' });
  }
}

module.exports = { signToken, verifyToken, requireAuth };
