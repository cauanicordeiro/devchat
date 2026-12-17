// backend/app.js - App Express + servidor HTTP + Socket.io
const express = require('express');
const cors = require('cors');
const http = require('http');
const dotenv = require('dotenv');
const { setupSocket } = require('./socket');

dotenv.config();

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:5173';

function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Cabeçalhos de segurança (CSP restrita: a API só responde JSON)
  const helmet = require('helmet');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  }));
  app.use(cors({ origin: FRONTEND_URL, credentials: true }));
  app.use(express.json({ limit: '16kb' }));

  // Blindagem: freio contra força bruta e cadastro em massa
  const rateLimit = require('express-rate-limit');

  // Com "trust proxy" ligado, req.ip já é o IP real do cliente atrás do
  // proxy da hospedagem. Ler o X-Forwarded-For na mão (primeiro IP da lista)
  // deixaria o cliente forjar o próprio IP e furar todos os freios.
  const { ipKeyGenerator } = rateLimit;
  const ipDoCliente = (req) => ipKeyGenerator(req.ip);
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    // Por IP + usuário: quem erra a própria senha não trava o login dos outros
    keyGenerator: (req) => `${ipDoCliente(req)}:${String(req.body?.username || '').toLowerCase()}`, 
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' },
  });
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    keyGenerator: ipDoCliente,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitos cadastros deste endereço. Tente mais tarde.' },
  });
  app.use('/auth/login', loginLimiter);
  app.use('/auth/register', registerLimiter);

  // Criação de salas pela comunidade: teto por endereço para evitar spam de salas
  const roomLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 5,
    keyGenerator: ipDoCliente,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas salas criadas. Aguarde um pouco para criar outra.' },
  });
  app.post('/rooms', roomLimiter);

  // Upload de áudio: teto por endereço para não virar depósito de arquivos
  const audioLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 30,
    keyGenerator: ipDoCliente,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitos áudios enviados. Aguarde um pouco.' },
  });
  app.post('/audio', audioLimiter);

  // Push: teto para assinar/testar, para ninguém transformar em spam
  const pushLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 20,
    keyGenerator: ipDoCliente,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas com notificações. Aguarde um pouco.' },
  });
  app.use('/push', pushLimiter);

  // Rota de saúde
  app.get('/', (req, res) => {
    res.json({ status: 'ok', service: 'devchat-api' });
  });

  app.use('/auth', require('./routes/auth'));
  app.use('/rooms', require('./routes/rooms'));
  app.use('/audio', require('./routes/audio'));
  app.use('/perfil', require('./routes/perfil'));
  app.use('/push', require('./routes/push'));

  // Rota inexistente e erros inesperados respondem JSON limpo,
  // sem vazar stack nem HTML padrão do Express.
  app.use((req, res) => res.status(404).json({ error: 'Rota não encontrada' }));
  app.use((err, req, res, next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Conteúdo muito grande' });
    }
    if (err instanceof SyntaxError && err.status === 400) {
      return res.status(400).json({ error: 'JSON inválido' });
    }
    console.error('Erro não tratado:', err.message);
    return res.status(500).json({ error: 'Erro interno do servidor' });
  });

  return app;
}

function createServer() {
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = setupSocket(httpServer, FRONTEND_URL);
  app.set('io', io);
  return { app, httpServer, io };
}

module.exports = { createApp, createServer };
