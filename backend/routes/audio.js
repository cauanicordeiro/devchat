// backend/routes/audio.js - Upload e entrega de mensagens de voz
// O áudio sobe antes da mensagem (POST /audio) e volta uma URL com nome
// aleatório; a mensagem em si vai pelo socket referenciando essa URL.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const TIPOS_ACEITOS = {
  'audio/webm': 'webm',
  'audio/mp4': 'mp4',
  'audio/x-m4a': 'm4a',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
};

const MAX_BYTES = 600 * 1024; // ~60s de voz comprimida cabe com folga

router.post(
  '/',
  requireAuth,
  express.raw({ type: Object.keys(TIPOS_ACEITOS), limit: MAX_BYTES }),
  (req, res) => {
    const ext = TIPOS_ACEITOS[req.headers['content-type']?.split(';')[0]];
    if (!ext || !Buffer.isBuffer(req.body) || req.body.length < 1024) {
      return res.status(400).json({ error: 'Áudio inválido' });
    }
    const nome = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    fs.writeFile(path.join(UPLOADS_DIR, nome), req.body, (err) => {
      if (err) {
        console.error('Erro ao salvar áudio:', err.message);
        return res.status(500).json({ error: 'Erro interno ao salvar o áudio' });
      }
      return res.status(201).json({ url: `/audio/${nome}` });
    });
  },
);

router.get('/:arquivo', requireAuth, (req, res) => {
  const nome = String(req.params.arquivo || '');
  if (!/^[a-f0-9]{32}\.(webm|mp4|ogg|m4a|mp3)$/.test(nome)) {
    return res.status(400).json({ error: 'Arquivo inválido' });
  }
  const caminho = path.join(UPLOADS_DIR, nome);
  if (!fs.existsSync(caminho)) {
    return res.status(404).json({ error: 'Áudio não encontrado' });
  }
  const ext = nome.split('.').pop();
  const tipo = Object.keys(TIPOS_ACEITOS).find((t) => TIPOS_ACEITOS[t] === ext);
  res.setHeader('Content-Type', tipo || 'application/octet-stream');
  res.setHeader('Cache-Control', 'private, max-age=86400');
  return fs.createReadStream(caminho).pipe(res);
});

module.exports = router;
