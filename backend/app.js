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

  app.use(cors({ origin: FRONTEND_URL, credentials: true }));
  app.use(express.json());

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
