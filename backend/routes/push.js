// backend/routes/push.js - Assinaturas de notificação push
const express = require('express');
const { run } = require('../db');
const { requireAuth } = require('../middleware/auth');
const {
  endpointValido, chavesValidas, chavePublica, enviarParaUsuario,
} = require('../push');

const router = express.Router();

// GET /push/chave-publica - chave VAPID pública para o navegador assinar
router.get('/chave-publica', requireAuth, async (req, res) => {
  try {
    return res.json({ chavePublica: await chavePublica() });
  } catch (err) {
    console.error('Erro ao gerar chave de push:', err.message);
    return res.status(500).json({ error: 'Erro interno ao preparar notificações' });
  }
});

// POST /push/assinar { subscription: { endpoint, keys: { p256dh, auth } } }
// O mesmo aparelho pode trocar de conta: o endpoint é único e passa a ser
// de quem assinou por último.
router.post('/assinar', requireAuth, async (req, res) => {
  const assinatura = req.body?.subscription;
  if (!assinatura || !endpointValido(assinatura.endpoint) || !chavesValidas(assinatura.keys)) {
    return res.status(400).json({ error: 'Assinatura de notificação inválida' });
  }
  try {
    await run(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id,
         p256dh = excluded.p256dh, auth = excluded.auth`,
      [req.user.id, assinatura.endpoint, assinatura.keys.p256dh, assinatura.keys.auth],
    );
    // Teto de aparelhos por conta: os mais antigos saem da lista.
    await run(
      `DELETE FROM push_subscriptions
       WHERE user_id = ? AND id NOT IN (
         SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 5
       )`,
      [req.user.id, req.user.id],
    );
    return res.status(201).json({ ok: true });
  } catch (err) {
    console.error('Erro ao assinar push:', err.message);
    return res.status(500).json({ error: 'Erro interno ao ativar notificações' });
  }
});

// DELETE /push/assinar { endpoint } - desativa neste aparelho
router.delete('/assinar', requireAuth, async (req, res) => {
  const endpoint = req.body?.endpoint;
  if (typeof endpoint !== 'string' || !endpoint) {
    return res.status(400).json({ error: 'Endpoint não informado' });
  }
  try {
    await run(
      'DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?',
      [endpoint, req.user.id],
    );
    return res.json({ ok: true });
  } catch (err) {
    console.error('Erro ao remover assinatura de push:', err.message);
    return res.status(500).json({ error: 'Erro interno ao desativar notificações' });
  }
});

// POST /push/teste - manda uma notificação de teste para os próprios aparelhos
router.post('/teste', requireAuth, async (req, res) => {
  try {
    const entregues = await enviarParaUsuario(req.user.id, {
      titulo: 'DevChat',
      corpo: 'Notificações funcionando por aqui 🔔',
      url: '/',
      tag: 'devchat-teste',
    });
    if (entregues === 0) {
      return res.status(404).json({ error: 'Nenhum aparelho com notificações ativas nesta conta' });
    }
    return res.json({ ok: true, entregues });
  } catch (err) {
    console.error('Erro ao enviar push de teste:', err.message);
    return res.status(500).json({ error: 'Erro interno ao enviar o teste' });
  }
});

module.exports = router;
