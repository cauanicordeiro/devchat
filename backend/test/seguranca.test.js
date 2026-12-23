// backend/test/seguranca.test.js - Blindagem: auth, áudio, perfil, push, socket
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.DB_PATH = `/tmp/devchat-test-seg-${process.pid}.db`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { io: ioClient } = require('socket.io-client');
const { createServer } = require('../app');
const { run, all } = require('../db');

let httpServer;
let baseUrl;

before(async () => {
  ({ httpServer } = createServer());
  await new Promise((resolve) => httpServer.listen(0, resolve));
  baseUrl = `http://localhost:${httpServer.address().port}`;
});

after(async () => {
  await new Promise((resolve) => httpServer.close(resolve));
  fs.rmSync(process.env.DB_PATH, { force: true });
});

async function postJson(path, body, token) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function registrar(username) {
  const { status, data } = await postJson('/auth/register', { username, password: 'senha123' });
  assert.equal(status, 201, `registro de ${username}`);
  return data;
}

function connectClient(token) {
  return new Promise((resolve, reject) => {
    const socket = ioClient(baseUrl, { auth: { token }, transports: ['websocket'] });
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
}

function emitWithAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

test('auth: tipos malformados viram 400, não 500', async () => {
  const r1 = await postJson('/auth/register', { username: { x: 1 }, password: '123456' });
  assert.equal(r1.status, 400);
  const r2 = await postJson('/auth/register', { username: 'validuser', password: 123456 });
  assert.equal(r2.status, 400);
  const r3 = await postJson('/auth/login', { username: ['a'], password: '123456' });
  assert.equal(r3.status, 400);
});

test('auth: caixa do username não cria conta duplicada e login aceita outra caixa', async () => {
  await registrar('AnaTeste');
  const dup = await postJson('/auth/register', { username: 'anatestE', password: 'senha123' });
  assert.equal(dup.status, 409);
  const login = await postJson('/auth/login', { username: 'ANATESTE', password: 'senha123' });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.username, 'AnaTeste');
});

test('auth: força bruta na mesma conta bate no freio (429)', async () => {
  await registrar('alvo_bruto');
  let ultimo;
  for (let i = 0; i < 11; i += 1) {
    ultimo = await postJson('/auth/login', { username: 'alvo_bruto', password: 'errada123' });
  }
  assert.equal(ultimo.status, 429);
});

test('auth: token de usuário apagado é recusado', async () => {
  const { token, user } = await registrar('apagado1');
  await run('DELETE FROM users WHERE id = ?', [user.id]);
  const res = await fetch(`${baseUrl}/rooms`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(res.status, 401);
});

test('áudio: assinatura falsa é recusada e só o dono envia o arquivo', async () => {
  const dona = await registrar('dona_audio');
  const outro = await registrar('outro_audio');

  const falso = await fetch(`${baseUrl}/audio`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${dona.token}`, 'Content-Type': 'audio/webm' },
    body: Buffer.alloc(2048, 7),
  });
  assert.equal(falso.status, 400);

  const bytes = Buffer.alloc(2048, 7);
  bytes.set([0x1a, 0x45, 0xdf, 0xa3], 0);
  const upload = await fetch(`${baseUrl}/audio`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${dona.token}`, 'Content-Type': 'audio/webm' },
    body: bytes,
  });
  assert.equal(upload.status, 201);
  const { url } = await upload.json();

  const socketOutro = await connectClient(outro.token);
  await emitWithAck(socketOutro, 'room:join', { roomId: 1 });
  const roubo = await emitWithAck(socketOutro, 'message:send', { tipo: 'audio', audioUrl: url, audioDuracao: 3 });
  assert.ok(roubo.error, 'repostar áudio alheio deve ser recusado');
  socketOutro.close();

  const socketDona = await connectClient(dona.token);
  await emitWithAck(socketDona, 'room:join', { roomId: 1 });
  const ok = await emitWithAck(socketDona, 'message:send', { tipo: 'audio', audioUrl: url, audioDuracao: 3 });
  assert.equal(ok.ok, true);
  socketDona.close();
});

test('perfil: nome de exibição não copia o @ de outra pessoa', async () => {
  const login = await postJson('/auth/login', { username: 'outro_audio', password: 'senha123' });
  const { token } = login.data;
  const res = await fetch(`${baseUrl}/perfil`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome_exibicao: 'AnaTeste' }),
  });
  assert.equal(res.status, 400);
});

test('push: teto de 5 aparelhos por conta', async () => {
  const { token, user } = await registrar('push_user');
  const chave = Buffer.alloc(65, 4).toString('base64url');
  const auth = Buffer.alloc(16, 5).toString('base64url');
  for (let i = 0; i < 6; i += 1) {
    const r = await postJson('/push/assinar', {
      subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/endpoint-${i}`, keys: { p256dh: chave, auth } },
    }, token);
    assert.equal(r.status, 201);
  }
  const linhas = await all('SELECT id FROM push_subscriptions WHERE user_id = ?', [user.id]);
  assert.equal(linhas.length, 5);
});

test('privacidade: cadastro novo não aceita e-mail como username', async () => {
  const r = await postJson('/auth/register', { username: 'nova@exemplo.com', password: 'senha123' });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /e-mail/);
});

test('privacidade: conta antiga com e-mail não expõe o e-mail em lugar nenhum', async () => {
  // Conta legada com "e-mail como username", como as criadas antes da
  // regra nova: entra direto no banco, com a mesma senha do push_user.
  await run(
    "INSERT INTO users (username, password) SELECT 'legada@exemplo.com', password FROM users WHERE username = 'push_user'",
  );

  // Login continua aceitando o e-mail, mas a sessão só carrega o handle.
  const login = await postJson('/auth/login', { username: 'legada@exemplo.com', password: 'senha123' });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.username, 'legada');
  assert.ok(!JSON.stringify(login.data).includes('exemplo.com'));

  const { token } = login.data;

  // Perfil pelo handle, sem o domínio em nenhum campo.
  const perfil = await fetch(`${baseUrl}/perfil/legada`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(perfil.status, 200);
  const perfilData = await perfil.json();
  assert.equal(perfilData.username, 'legada');
  assert.ok(!JSON.stringify(perfilData).includes('exemplo.com'));

  // Mensagem ao vivo, presença e histórico também só com o handle.
  const socket = await connectClient(token);
  const join = await emitWithAck(socket, 'room:join', { roomId: 1 });
  assert.ok(join.users.every((u) => !String(u.username).includes('@')));
  const envio = await emitWithAck(socket, 'message:send', { content: 'oi da legada' });
  assert.equal(envio.ok, true);
  assert.equal(envio.message.username, 'legada');
  socket.close();

  const historico = await fetch(`${baseUrl}/rooms/1/messages`, { headers: { Authorization: `Bearer ${token}` } });
  const mensagens = await historico.json();
  assert.ok(mensagens.every((m) => !String(m.username).includes('@')));
  assert.ok(!JSON.stringify(mensagens).includes('exemplo.com'));

  // Ninguém usa o handle da conta legada como nome de exibição.
  const outra = await postJson('/auth/login', { username: 'outro_audio', password: 'senha123' });
  const copia = await fetch(`${baseUrl}/perfil`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${outra.data.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ nome_exibicao: 'legada' }),
  });
  assert.equal(copia.status, 400);
});

test('privacidade: conta antiga com username começando com @ não fica sem nome', async () => {
  await run(
    "INSERT INTO users (username, password) SELECT '@fantasma', password FROM users WHERE username = 'push_user'",
  );

  const login = await postJson('/auth/login', { username: '@fantasma', password: 'senha123' });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.username, 'fantasma');

  const socket = await connectClient(login.data.token);
  await emitWithAck(socket, 'room:join', { roomId: 1 });
  const envio = await emitWithAck(socket, 'message:send', { content: 'oi do fantasma' });
  assert.equal(envio.ok, true);
  assert.equal(envio.message.username, 'fantasma');
  socket.close();
});

test('socket: teto de conexões por conta', async () => {
  const login = await postJson('/auth/login', { username: 'push_user', password: 'senha123' });
  const { token } = login.data;
  const sockets = [];
  for (let i = 0; i < 5; i += 1) sockets.push(await connectClient(token));
  await assert.rejects(connectClient(token), /Muitas conexões/);
  sockets.forEach((s) => s.close());
});

test('auth: logout revoga o token no servidor (REST e socket)', async () => {
  // Reusa conta de teste anterior: cadastro tem freio por IP.
  const entrada = await postJson('/auth/login', { username: 'dona_audio', password: 'senha123' });
  assert.equal(entrada.status, 200);
  const { token } = entrada.data;
  const antes = await fetch(`${baseUrl}/rooms`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(antes.status, 200);
  const saida = await postJson('/auth/logout', {}, token);
  assert.equal(saida.status, 200);
  // O mesmo token, reutilizado depois do logout, não entra mais.
  const depois = await fetch(`${baseUrl}/rooms`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(depois.status, 401);
  await assert.rejects(connectClient(token));
  // Login novo emite token da versão atual e volta a funcionar.
  const login = await postJson('/auth/login', { username: 'dona_audio', password: 'senha123' });
  assert.equal(login.status, 200);
  const volta = await fetch(`${baseUrl}/rooms`, { headers: { Authorization: `Bearer ${login.data.token}` } });
  assert.equal(volta.status, 200);
});

