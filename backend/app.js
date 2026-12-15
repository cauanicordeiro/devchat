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
  app.use(cors({ origin: FRONTEND_URL, credentials: true }));
  app.use(express.json({ limit: '16kb' }));

  // Blindagem: freio contra força bruta e cadastro em massa
  const rateLimit = require('express-rate-limit');
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' },
  });
  const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Muitos cadastros deste endereço. Tente mais tarde.' },
  });
  app.use('/auth/login', loginLimiter);
  app.use('/auth/register', registerLimiter);

  // Rota de saúde
  app.get('/', (req, res) => {
    res.json({ status: 'ok', service: 'devchat-api' });
  });

  app.use('/auth', require('./routes/auth'));
  app.use('/rooms', require('./routes/rooms'));

  return app;
}

function createServer() {
  const app = createApp();
  const httpServer = http.createServer(app);
  const io = setupSocket(httpServer, FRONTEND_URL);
  return { app, httpServer, io };
}

module.exports = { createApp, createServer };
