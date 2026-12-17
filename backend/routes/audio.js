// backend/routes/audio.js - Upload e entrega de mensagens de voz
// O áudio sobe antes da mensagem (POST /audio) e volta uma URL com nome
// aleatório; a mensagem em si vai pelo socket referenciando essa URL.
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { requireAuth } = require('../middleware/auth');
const { run, all } = require('../db');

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

// O Content-Type vem do cliente; a assinatura do arquivo confirma o tipo.
function assinaturaConfere(ext, buf) {
  if (buf.length < 12) return false;
  if (ext === 'webm') return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  if (ext === 'ogg') return buf.toString('ascii', 0, 4) === 'OggS';
  if (ext === 'mp3') return buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
  return buf.toString('ascii', 4, 8) === 'ftyp'; // mp4 e m4a
}

router.post(
  '/',
  requireAuth,
  express.raw({ type: Object.keys(TIPOS_ACEITOS), limit: MAX_BYTES }),
  async (req, res) => {
    const ext = TIPOS_ACEITOS[req.headers['content-type']?.split(';')[0]];
    if (!ext || !Buffer.isBuffer(req.body) || req.body.length < 1024 || !assinaturaConfere(ext, req.body)) {
      return res.status(400).json({ error: 'Áudio inválido' });
    }
    const nome = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    try {
      await fs.promises.writeFile(path.join(UPLOADS_DIR, nome), req.body);
      await run('INSERT INTO audio_uploads (arquivo, user_id) VALUES (?, ?)', [nome, req.user.id]);
      return res.status(201).json({ url: `/audio/${nome}` });
    } catch (err) {
      console.error('Erro ao salvar áudio:', err.message);
      return res.status(500).json({ error: 'Erro interno ao salvar o áudio' });
    }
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

// Upload que nunca virou mensagem não fica no disco para sempre:
// apaga arquivos com mais de 24h que nenhuma mensagem referencia.
async function limparOrfaos() {
  try {
    const usados = new Set(
      (await all('SELECT audio_url FROM messages WHERE audio_url IS NOT NULL'))
        .map((r) => path.basename(r.audio_url)),
    );
    const limite = Date.now() - 24 * 60 * 60 * 1000;
    const arquivos = await fs.promises.readdir(UPLOADS_DIR).catch(() => []);
    for (const nome of arquivos) {
      if (usados.has(nome)) continue;
      const caminho = path.join(UPLOADS_DIR, nome);
      const stat = await fs.promises.stat(caminho).catch(() => null);
      if (stat && stat.mtimeMs < limite) {
        await fs.promises.unlink(caminho).catch(() => {});
        await run('DELETE FROM audio_uploads WHERE arquivo = ?', [nome]).catch(() => {});
      }
    }
  } catch (err) {
    console.error('Erro na limpeza de áudios órfãos:', err.message);
  }
}

setTimeout(limparOrfaos, 30 * 1000).unref?.();
setInterval(limparOrfaos, 6 * 60 * 60 * 1000).unref?.();

module.exports = router;
module.exports.limparOrfaos = limparOrfaos;
