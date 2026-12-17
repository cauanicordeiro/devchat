// backend/push.js - Notificações push (Web Push + VAPID)
//
// Como funciona:
// - No primeiro boot, o servidor gera um par de chaves VAPID e guarda no banco
//   (tabela configuracoes). A chave privada nunca sai do servidor; a pública
//   é entregue ao frontend para criar a assinatura no navegador.
// - Cada aparelho que ativa notificações vira uma linha em push_subscriptions.
// - Mensagem nova gera push só para quem assinou e está OFFLINE (sem nenhum
//   socket conectado) — quem está com o app aberto já vê em tempo real.
// - Assinatura morta (404/410 do serviço de push) é apagada na hora.
const webpush = require('web-push');
const { get, run, all } = require('./db');
const { handlePublico } = require('./handle');

// O "subject" do VAPID identifica o remetente para os serviços de push.
// Usamos a URL pública do app (não expõe e-mail pessoal de ninguém).
const VAPID_SUBJECT = process.env.VAPID_SUBJECT || 'https://devchat-eight.vercel.app';

// Serviços de push conhecidos. A assinatura só é aceita se o endpoint for de
// um deles — isso impede usar o servidor para disparar requisições a
// endereços arbitrários (SSRF) disfarçados de "assinatura".
const HOSTS_PUSH = [
  'fcm.googleapis.com', // Chrome / Android
  'updates.push.services.mozilla.com', // Firefox
  'web.push.apple.com', // Safari / iOS
];
const SUFIXOS_PUSH = ['.push.apple.com', '.notify.windows.com']; // Apple / Edge

function endpointValido(endpoint) {
  if (typeof endpoint !== 'string' || endpoint.length > 500) return false;
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  return HOSTS_PUSH.includes(url.hostname)
    || SUFIXOS_PUSH.some((sufixo) => url.hostname.endsWith(sufixo));
}

function chavesValidas(keys) {
  if (!keys || typeof keys !== 'object') return false;
  const { p256dh, auth } = keys;
  const base64url = /^[A-Za-z0-9_-]+$/;
  return typeof p256dh === 'string' && p256dh.length >= 80 && p256dh.length <= 120
    && base64url.test(p256dh)
    && typeof auth === 'string' && auth.length >= 16 && auth.length <= 40
    && base64url.test(auth);
}

let chavesVapid = null;

// Lê as chaves do banco; na primeira vez, gera e persiste.
async function garantirChaves() {
  if (chavesVapid) return chavesVapid;
  const publica = await get("SELECT valor FROM configuracoes WHERE chave = 'vapid_publica'");
  const privada = await get("SELECT valor FROM configuracoes WHERE chave = 'vapid_privada'");
  if (publica && privada) {
    chavesVapid = { publicKey: publica.valor, privateKey: privada.valor };
  } else {
    const geradas = webpush.generateVAPIDKeys();
    await run("INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('vapid_publica', ?)", [geradas.publicKey]);
    await run("INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES ('vapid_privada', ?)", [geradas.privateKey]);
    chavesVapid = geradas;
    console.log('Chaves VAPID geradas e guardadas no banco.');
  }
  webpush.setVapidDetails(VAPID_SUBJECT, chavesVapid.publicKey, chavesVapid.privateKey);
  return chavesVapid;
}

async function chavePublica() {
  const chaves = await garantirChaves();
  return chaves.publicKey;
}

// Enviador substituível nos testes (evita rede de verdade na suíte).
let enviarPush = (assinatura, payload) => webpush.sendNotification(assinatura, payload, {
  TTL: 3600,
  urgency: 'normal',
});

function _definirEnviador(fn) {
  enviarPush = fn;
}

async function apagarAssinatura(endpoint) {
  await run('DELETE FROM push_subscriptions WHERE endpoint = ?', [endpoint]);
}

// Envia para todas as assinaturas de um usuário. Retorna quantas receberam.
async function enviarParaUsuario(userId, payload) {
  await garantirChaves();
  const assinaturas = await all(
    'SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?',
    [userId],
  );
  let entregues = 0;
  await Promise.all(assinaturas.map(async (linha) => {
    const assinatura = {
      endpoint: linha.endpoint,
      keys: { p256dh: linha.p256dh, auth: linha.auth },
    };
    try {
      await enviarPush(assinatura, JSON.stringify(payload));
      entregues += 1;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) {
        // Aparelho desinstalou o app ou revogou: limpa para não tentar de novo.
        await apagarAssinatura(linha.endpoint).catch(() => {});
      } else {
        console.error('Erro ao enviar push:', err.message);
      }
    }
  }));
  return entregues;
}

// Nome curto para a tela de bloqueio: o nome de exibição escolhido pela
// pessoa vem primeiro. Sem ele, corta o username antes do @, porque
// username pode ser um e-mail inteiro e notificação não é lugar de expor
// e-mail de ninguém.
function nomeExibicao(message) {
  const exibicao = typeof message === 'object'
    ? String(message?.nome_exibicao || '').trim()
    : '';
  if (exibicao) return exibicao.slice(0, 24);
  const username = typeof message === 'object' ? message?.username : message;
  return handlePublico(username || 'alguém').slice(0, 24);
}

function trechoDaMensagem(message) {
  if (message.tipo === 'figurinha') return 'enviou uma figurinha';
  if (message.tipo === 'audio') return 'enviou um áudio';
  return String(message.content || '').slice(0, 80);
}

function montarPayload(message, salaSlug) {
  return {
    titulo: `DevChat #${salaSlug}`,
    corpo: `${nomeExibicao(message)}: ${trechoDaMensagem(message)}`,
    url: `/?sala=${message.room_id}`,
    // Tag por sala: mensagens seguidas substituem a notificação anterior
    // em vez de empilhar dez banners na tela de bloqueio.
    tag: `devchat-sala-${message.room_id}`,
  };
}

// Pausa por sala e pessoa: conversa animada não vira metralhadora de
// notificação (a tag já colapsa o banner; aqui economizamos o envio).
const PAUSA_PUSH_MS = 90 * 1000;
const ultimoPushPorSala = new Map();

function emPausa(roomId, userId) {
  const agora = Date.now();
  if (ultimoPushPorSala.size > 10000) {
    for (const [k, t] of ultimoPushPorSala) {
      if (agora - t >= PAUSA_PUSH_MS) ultimoPushPorSala.delete(k);
    }
  }
  return agora - (ultimoPushPorSala.get(`${roomId}:${userId}`) || 0) < PAUSA_PUSH_MS;
}

function marcarPush(roomId, userId) {
  ultimoPushPorSala.set(`${roomId}:${userId}`, Date.now());
}

// Chamado pelo socket a cada mensagem nova. usuariosOnline é o conjunto de
// ids olhando o app agora (tela visível e sinal recente; quem está no app
// não recebe push duplicado).
async function notificarNovaMensagem(message, salaSlug, usuariosOnline) {
  const payload = montarPayload(message, salaSlug);
  const destinatarios = await all(
    'SELECT DISTINCT user_id FROM push_subscriptions WHERE user_id != ?',
    [message.user_id],
  );
  const candidatos = destinatarios
    .map((linha) => linha.user_id)
    .filter((id) => !usuariosOnline.has(id))
    .filter((id) => !emPausa(message.room_id, id));
  // A pausa só começa quando o push sai de verdade: envio que falhou não
  // pode silenciar a pessoa por 90s.
  const resultados = await Promise.all(candidatos.map(async (id) => {
    const entregues = await enviarParaUsuario(id, payload);
    if (entregues > 0) marcarPush(message.room_id, id);
    return entregues;
  }));
  const notificados = resultados.filter((n) => n > 0).length;
  // Contagens apenas, sem ids nem endpoints: diagnóstico de "por que não
  // chegou" direto no log, sem expor dado de ninguém.
  console.log(`[push] sala ${message.room_id}: ${destinatarios.length} assinantes, ${notificados} notificados`);
  return notificados;
}

module.exports = {
  endpointValido,
  chavesValidas,
  chavePublica,
  enviarParaUsuario,
  notificarNovaMensagem,
  montarPayload,
  nomeExibicao,
  _definirEnviador,
};
