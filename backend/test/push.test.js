// backend/test/push.test.js - Testes das notificações push (sem rede de verdade)
process.env.DB_PATH = `/tmp/devchat-push-test-${process.pid}.db`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { createServer } = require('../app');
const push = require('../push');
const {
  usuariosAtivos,
  _registrarConexao,
  _removerConexao,
  _marcarVisibilidade,
  _connectedUsers,
} = require('../socket');

let httpServer;
let baseUrl;
let envios = []; // { endpoint, payload } capturados pelo enviador falso

before(async () => {
  push._definirEnviador(async (assinatura, payload) => {
    envios.push({ endpoint: assinatura.endpoint, payload: JSON.parse(payload) });
  });
  ({ httpServer } = createServer());
  await new Promise((resolve) => httpServer.listen(0, resolve));
  baseUrl = `http://localhost:${httpServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer.close(resolve));
  fs.rmSync(process.env.DB_PATH, { force: true });
});

async function req(method, path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function criarUsuario(username) {
  const { data } = await req('POST', '/auth/register', { body: { username, password: '123456' } });
  return data;
}

// Gera chaves no formato real de uma assinatura Web Push
function assinaturaFalsa(endpoint) {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: crypto.randomBytes(16).toString('base64url'),
    },
  };
}

const ENDPOINT_FCM = 'https://fcm.googleapis.com/fcm/send/abc123-teste';

test('chave pública: exige login, é estável e tem formato VAPID', async () => {
  const semLogin = await req('GET', '/push/chave-publica');
  assert.equal(semLogin.status, 401);

  const ana = await criarUsuario('push-ana');
  const primeira = await req('GET', '/push/chave-publica', { token: ana.token });
  assert.equal(primeira.status, 200);
  assert.match(primeira.data.chavePublica, /^[A-Za-z0-9_-]{80,}$/);

  const segunda = await req('GET', '/push/chave-publica', { token: ana.token });
  assert.equal(segunda.data.chavePublica, primeira.data.chavePublica);
});

test('assinar: recusa endpoint fora dos serviços de push e chaves inválidas', async () => {
  const bruno = await criarUsuario('push-bruno');

  const hostEstranho = await req('POST', '/push/assinar', {
    token: bruno.token,
    body: { subscription: assinaturaFalsa('https://exemplo-malicioso.com/hook') },
  });
  assert.equal(hostEstranho.status, 400);

  const semHttps = await req('POST', '/push/assinar', {
    token: bruno.token,
    body: { subscription: assinaturaFalsa('http://fcm.googleapis.com/fcm/send/x') },
  });
  assert.equal(semHttps.status, 400);

  const chavesRuins = await req('POST', '/push/assinar', {
    token: bruno.token,
    body: { subscription: { endpoint: ENDPOINT_FCM, keys: { p256dh: 'curta', auth: 'x' } } },
  });
  assert.equal(chavesRuins.status, 400);
});

test('assinar + teste: assina uma vez só por aparelho e o teste chega', async () => {
  const carla = await criarUsuario('push-carla');

  const semAssinatura = await req('POST', '/push/teste', { token: carla.token });
  assert.equal(semAssinatura.status, 404);

  const assinatura = assinaturaFalsa(ENDPOINT_FCM);
  const primeira = await req('POST', '/push/assinar', { token: carla.token, body: { subscription: assinatura } });
  assert.equal(primeira.status, 201);
  const repetida = await req('POST', '/push/assinar', { token: carla.token, body: { subscription: assinatura } });
  assert.equal(repetida.status, 201);

  envios = [];
  const teste = await req('POST', '/push/teste', { token: carla.token });
  assert.equal(teste.status, 200);
  assert.equal(teste.data.entregues, 1); // upsert: continua sendo 1 aparelho
  assert.equal(envios.length, 1);
  assert.equal(envios[0].payload.titulo, 'DevChat');
});

test('desativar: só o dono remove a própria assinatura', async () => {
  const dono = await criarUsuario('push-dono');
  const outro = await criarUsuario('push-outro');
  const assinatura = assinaturaFalsa('https://web.push.apple.com/abc-teste');
  await req('POST', '/push/assinar', { token: dono.token, body: { subscription: assinatura } });

  await req('DELETE', '/push/assinar', { token: outro.token, body: { endpoint: assinatura.endpoint } });
  envios = [];
  const aindaChega = await req('POST', '/push/teste', { token: dono.token });
  assert.equal(aindaChega.data.entregues, 1);

  await req('DELETE', '/push/assinar', { token: dono.token, body: { endpoint: assinatura.endpoint } });
  const naoChega = await req('POST', '/push/teste', { token: dono.token });
  assert.equal(naoChega.status, 404);
});

test('mensagem nova: push só para assinante offline, nunca para o autor', async () => {
  // A autora da mensagem abaixo é uma conta antiga com e-mail como
  // username (o cadastro novo não aceita mais "@"); aqui ela só precisa
  // existir para assinar o push.
  const autora = await criarUsuario('autora-push');
  const leitora = await criarUsuario('push-leitora');
  await req('POST', '/push/assinar', {
    token: autora.token,
    body: { subscription: assinaturaFalsa('https://fcm.googleapis.com/fcm/send/autora') },
  });
  await req('POST', '/push/assinar', {
    token: leitora.token,
    body: { subscription: assinaturaFalsa('https://fcm.googleapis.com/fcm/send/leitora') },
  });

  const mensagem = {
    room_id: 7,
    user_id: autora.user.id,
    username: 'autora@exemplo.com',
    tipo: 'texto',
    content: 'Alguém viu o deploy de hoje?',
  };

  const paraLeitora = () => envios.filter(
    (e) => e.endpoint === 'https://fcm.googleapis.com/fcm/send/leitora',
  );
  const paraAutora = () => envios.filter(
    (e) => e.endpoint === 'https://fcm.googleapis.com/fcm/send/autora',
  );

  // Leitora com o app aberto: nada de push duplicado para ela
  envios = [];
  await push.notificarNovaMensagem(mensagem, 'geral', new Set([leitora.user.id]));
  assert.equal(paraLeitora().length, 0);
  assert.equal(paraAutora().length, 0);

  // Leitora offline: recebe; a autora, nunca
  envios = [];
  await push.notificarNovaMensagem(mensagem, 'geral', new Set());
  assert.equal(paraLeitora().length, 1);
  assert.equal(paraAutora().length, 0);
  assert.equal(paraLeitora()[0].payload.titulo, 'DevChat #geral');
  // O e-mail da autora não vaza para a tela de bloqueio
  assert.equal(paraLeitora()[0].payload.corpo, 'autora: Alguém viu o deploy de hoje?');
  assert.equal(paraLeitora()[0].payload.url, '/?sala=7');
  assert.equal(paraLeitora()[0].payload.tag, 'devchat-sala-7');
});

test('payload: figurinha e áudio viram texto curto, sem conteúdo inventado', () => {
  const figurinha = push.montarPayload(
    { room_id: 1, username: 'ana', tipo: 'figurinha', content: '' }, 'geral',
  );
  assert.equal(figurinha.corpo, 'ana: enviou uma figurinha');

  const audio = push.montarPayload(
    { room_id: 1, username: 'ana', tipo: 'audio', content: '' }, 'geral',
  );
  assert.equal(audio.corpo, 'ana: enviou um áudio');
});

test('payload: nome de exibição aparece no push e o e-mail continua fora', () => {
  const comNome = push.montarPayload(
    {
      room_id: 1,
      username: 'autora@exemplo.com',
      nome_exibicao: 'Cauani',
      tipo: 'texto',
      content: 'oi',
    },
    'geral',
  );
  assert.equal(comNome.corpo, 'Cauani: oi');

  const semNome = push.montarPayload(
    { room_id: 1, username: 'autora@exemplo.com', nome_exibicao: '', tipo: 'texto', content: 'oi' },
    'geral',
  );
  assert.equal(semNome.corpo, 'autora: oi');
});

test('assinatura morta (410) é apagada e não tenta de novo', async () => {
  const sumida = await criarUsuario('push-sumida');
  const assinatura = assinaturaFalsa('https://updates.push.services.mozilla.com/wpush/v2/sumida');
  await req('POST', '/push/assinar', { token: sumida.token, body: { subscription: assinatura } });

  let tentativas = 0;
  push._definirEnviador(async () => {
    tentativas += 1;
    const erro = new Error('Gone');
    erro.statusCode = 410;
    throw erro;
  });
  const entregues = await push.enviarParaUsuario(sumida.user.id, { titulo: 'x' });
  assert.equal(entregues, 0);
  assert.equal(tentativas, 1);

  await push.enviarParaUsuario(sumida.user.id, { titulo: 'x' });
  assert.equal(tentativas, 1); // segunda vez nem tenta: assinatura limpa

  push._definirEnviador(async (assinaturaEnvio, payload) => {
    envios.push({ endpoint: assinaturaEnvio.endpoint, payload: JSON.parse(payload) });
  });
});

test('presença: socket oculto ou silencioso não segura o push', async () => {
  const autora = await criarUsuario('autora-presenca');
  const leitora = await criarUsuario('leitora-presenca');
  await req('POST', '/push/assinar', {
    token: leitora.token,
    body: { subscription: assinaturaFalsa('https://fcm.googleapis.com/fcm/send/presenca') },
  });
  const paraLeitora = () => envios.filter(
    (e) => e.endpoint === 'https://fcm.googleapis.com/fcm/send/presenca',
  );
  const mensagem = {
    room_id: 8,
    user_id: autora.user.id,
    username: 'autora-presenca',
    tipo: 'texto',
    content: 'Teste de presença',
  };

  // App aberto e visível: está ativa, push segurado
  _registrarConexao(leitora.user.id, 'socket-teste');
  assert.equal(usuariosAtivos().has(leitora.user.id), true);
  envios = [];
  await push.notificarNovaMensagem(mensagem, 'geral', usuariosAtivos());
  assert.equal(paraLeitora().length, 0);

  // Trocou de app (tela oculta) com o socket ainda vivo: recebe push
  _marcarVisibilidade(leitora.user.id, 'socket-teste', false);
  assert.equal(usuariosAtivos().has(leitora.user.id), false);
  envios = [];
  await push.notificarNovaMensagem(mensagem, 'geral', usuariosAtivos());
  assert.equal(paraLeitora().length, 1);

  // Visível de novo, mas sem sinal há mais de 45s (PWA suspenso): recebe
  _marcarVisibilidade(leitora.user.id, 'socket-teste', true);
  _connectedUsers.get(leitora.user.id).get('socket-teste').ultimoSinal = Date.now() - 60000;
  assert.equal(usuariosAtivos().has(leitora.user.id), false);

  _removerConexao(leitora.user.id, 'socket-teste');
  assert.equal(usuariosAtivos().has(leitora.user.id), false);
});
