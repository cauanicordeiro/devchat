// backend/test/chat.test.js - Testes de integração: auth REST + fluxo Socket.io
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.DB_PATH = `/tmp/devchat-test-${process.pid}.db`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { io: ioClient } = require('socket.io-client');
const { createServer } = require('../app');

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

async function postJson(path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function getJson(path, token) {
  const res = await fetch(`${baseUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: res.status, data: await res.json() };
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

function waitForEvent(socket, event, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout esperando ${event}`)), timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

test('health responde ok', async () => {
  const res = await fetch(`${baseUrl}/`);
  const data = await res.json();
  assert.equal(res.status, 200);
  assert.equal(data.status, 'ok');
});

test('auth: register cria usuário, login retorna token, duplicado é recusado', async () => {
  const created = await postJson('/auth/register', { username: 'ana', password: '123456' });
  assert.equal(created.status, 201);
  assert.ok(created.data.token);
  assert.equal(created.data.user.username, 'ana');

  const duplicate = await postJson('/auth/register', { username: 'ana', password: '123456' });
  assert.equal(duplicate.status, 409);

  const wrong = await postJson('/auth/login', { username: 'ana', password: 'errada' });
  assert.equal(wrong.status, 401);

  const logged = await postJson('/auth/login', { username: 'ana', password: '123456' });
  assert.equal(logged.status, 200);
  assert.ok(logged.data.token);
});

test('rooms: lista salas semeadas e exige autenticação', async () => {
  const unauthenticated = await fetch(`${baseUrl}/rooms`);
  assert.equal(unauthenticated.status, 401);

  const { data } = await postJson('/auth/login', { username: 'ana', password: '123456' });
  const rooms = await getJson('/rooms', data.token);
  assert.equal(rooms.status, 200);
  assert.deepEqual(
    rooms.data.map((r) => r.slug),
    ['geral', 'javascript', 'java', 'carreira', 'duvidas'],
  );
});

test('socket: dois clientes na mesma sala trocam mensagem, presença e histórico', async () => {
  const ana = (await postJson('/auth/login', { username: 'ana', password: '123456' })).data;
  const bruno = (await postJson('/auth/register', { username: 'bruno', password: '123456' })).data;

  const rooms = (await getJson('/rooms', ana.token)).data;
  const roomId = rooms[0].id;

  const socketAna = await connectClient(ana.token);
  const socketBruno = await connectClient(bruno.token);

  try {
    const joinAna = await emitWithAck(socketAna, 'room:join', { roomId });
    assert.equal(joinAna.ok, true);

    // Ana deve ver Bruno entrar na presença
    const presencePromise = waitForEvent(socketAna, 'presence:update');
    const joinBruno = await emitWithAck(socketBruno, 'room:join', { roomId });
    assert.equal(joinBruno.ok, true);
    assert.equal(joinBruno.users.length, 2);

    const presence = await presencePromise;
    assert.deepEqual(
      presence.users.map((u) => u.username).sort(),
      ['ana', 'bruno'],
    );

    // Bruno envia, Ana recebe em tempo real
    const messagePromise = waitForEvent(socketAna, 'message:new');
    const ack = await emitWithAck(socketBruno, 'message:send', { content: 'Olá, Ana! Testando o DevChat.' });
    assert.equal(ack.ok, true);

    const received = await messagePromise;
    assert.equal(received.content, 'Olá, Ana! Testando o DevChat.');
    assert.equal(received.username, 'bruno');
    assert.equal(received.room_id, roomId);

    // Indicador "digitando..."
    const typingPromise = waitForEvent(socketAna, 'typing:update');
    socketBruno.emit('typing:start');
    const typing = await typingPromise;
    assert.equal(typing.typing, true);
    assert.equal(typing.user.username, 'bruno');

    // Histórico REST contém a mensagem
    const history = await getJson(`/rooms/${roomId}/messages`, ana.token);
    assert.equal(history.status, 200);
    assert.equal(history.data.length, 1);
    assert.equal(history.data[0].content, 'Olá, Ana! Testando o DevChat.');

    // Bruno sai: presença da Ana volta a ter só ela
    const presenceAfterPromise = waitForEvent(socketAna, 'presence:update');
    socketBruno.disconnect();
    const presenceAfter = await presenceAfterPromise;
    assert.deepEqual(presenceAfter.users.map((u) => u.username), ['ana']);
  } finally {
    socketAna.disconnect();
    socketBruno.disconnect();
  }
});

test('socket: conexão sem token é recusada', async () => {
  await assert.rejects(() => connectClient('token-invalido'));
});
