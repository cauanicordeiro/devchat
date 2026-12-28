// backend/test/chat.test.js - Testes de integração: auth REST + fluxo Socket.io
process.env.JWT_SECRET = 'segredo-de-teste';
process.env.DB_PATH = `/tmp/devchat-test-${process.pid}.db`;

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { io: ioClient } = require('socket.io-client');
const { createServer } = require('../app');
const { run } = require('../db');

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

test('auth: e-mail não vira username e handle de conta antiga não pode ser recadastrado', async () => {
  const comEmail = await postJson('/auth/register', { username: 'nova@exemplo.com', password: '123456' });
  assert.equal(comEmail.status, 400);

  // Conta antiga com e-mail como username: o handle dela fica reservado.
  const legada = await postJson('/auth/register', { username: 'legada_chat', password: '123456' });
  assert.equal(legada.status, 201);
  await run("UPDATE users SET username = 'legada_chat@exemplo.com' WHERE id = ?", [legada.data.user.id]);

  const colisao = await postJson('/auth/register', { username: 'legada_chat', password: '123456' });
  assert.equal(colisao.status, 409);

  // O login com o e-mail continua funcionando, mas a sessão traz só o handle.
  const login = await postJson('/auth/login', { username: 'legada_chat@exemplo.com', password: '123456' });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.username, 'legada_chat');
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

test('recursos novos: resposta citada, figurinha, reação e áudio', async () => {
  const ana = (await postJson('/auth/login', { username: 'ana', password: '123456' })).data;
  const bruno = (await postJson('/auth/login', { username: 'bruno', password: '123456' })).data;
  const rooms = (await getJson('/rooms', ana.token)).data;
  const roomId = rooms[0].id;

  const socketAna = await connectClient(ana.token);
  const socketBruno = await connectClient(bruno.token);
  try {
    await emitWithAck(socketAna, 'room:join', { roomId });
    await emitWithAck(socketBruno, 'room:join', { roomId });

    // Mensagem original + resposta citando ela
    const original = await emitWithAck(socketAna, 'message:send', { content: 'Alguém viu o deploy?' });
    assert.equal(original.ok, true);
    const respostaPromise = waitForEvent(socketAna, 'message:new');
    const resposta = await emitWithAck(socketBruno, 'message:send', {
      content: 'Vi sim, subiu!',
      replyToId: original.message.id,
    });
    assert.equal(resposta.ok, true);
    assert.equal(resposta.message.reply_to.id, original.message.id);
    assert.equal(resposta.message.reply_to.username, 'ana');
    assert.match(resposta.message.reply_to.trecho, /deploy/);
    await respostaPromise;

    // Citação de mensagem inexistente é recusada
    const citacaoRuim = await emitWithAck(socketBruno, 'message:send', {
      content: 'oi',
      replyToId: 999999,
    });
    assert.ok(citacaoRuim.error);

    // Figurinha válida entra; fora da lista é recusada
    const figurinha = await emitWithAck(socketAna, 'message:send', {
      tipo: 'figurinha',
      stickerId: 'foguete',
    });
    assert.equal(figurinha.ok, true);
    assert.equal(figurinha.message.tipo, 'figurinha');
    assert.equal(figurinha.message.sticker_id, 'foguete');
    const figurinhaRuim = await emitWithAck(socketAna, 'message:send', {
      tipo: 'figurinha',
      stickerId: 'imagem-qualquer',
    });
    assert.ok(figurinhaRuim.error);

    // Reação: adiciona, aparece agrupada, e o segundo toque remove
    const reacaoPromise = waitForEvent(socketAna, 'reaction:update');
    const reacao = await emitWithAck(socketBruno, 'reaction:toggle', {
      messageId: original.message.id,
      emoji: '🔥',
    });
    assert.equal(reacao.ok, true);
    assert.deepEqual(reacao.reactions, [{ emoji: '🔥', count: 1, users: [bruno.user.id] }]);
    await reacaoPromise;
    const reacaoOff = await emitWithAck(socketBruno, 'reaction:toggle', {
      messageId: original.message.id,
      emoji: '🔥',
    });
    assert.deepEqual(reacaoOff.reactions, []);
    const reacaoRuim = await emitWithAck(socketBruno, 'reaction:toggle', {
      messageId: original.message.id,
      emoji: '💣',
    });
    assert.ok(reacaoRuim.error);

    // Áudio: upload pequeno válido vira mensagem; tipo errado é recusado
    // (bytes com a assinatura real do WebM/EBML, como o navegador envia)
    const audioBytes = Buffer.alloc(2048, 7);
    audioBytes.set([0x1a, 0x45, 0xdf, 0xa3], 0);
    const upload = await fetch(`${baseUrl}/audio`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ana.token}`, 'Content-Type': 'audio/webm' },
      body: audioBytes,
    });
    assert.equal(upload.status, 201);
    const { url } = await upload.json();
    assert.match(url, /^\/audio\/[a-f0-9]{32}\.webm$/);

    const audioMsg = await emitWithAck(socketAna, 'message:send', {
      tipo: 'audio',
      audioUrl: url,
      audioDuracao: 5,
    });
    assert.equal(audioMsg.ok, true);
    assert.equal(audioMsg.message.tipo, 'audio');
    assert.equal(audioMsg.message.audio_duracao, 5);

    const audioRuim = await emitWithAck(socketAna, 'message:send', {
      tipo: 'audio',
      audioUrl: '/audio/naoexiste.webm',
      audioDuracao: 5,
    });
    assert.ok(audioRuim.error);

    // Histórico traz citação e tipos novos
    const history = await getJson(`/rooms/${roomId}/messages`, ana.token);
    const tipos = history.data.map((m) => m.tipo);
    assert.ok(tipos.includes('figurinha'));
    assert.ok(tipos.includes('audio'));
    const citada = history.data.find((m) => m.reply_to);
    assert.equal(citada.reply_to.id, original.message.id);
  } finally {
    socketAna.disconnect();
    socketBruno.disconnect();
  }
});

test('edição: só o autor altera texto na sala e todos recebem a mudança', async () => {
  const autora = (await postJson('/auth/register', { username: 'editora', password: '123456' })).data;
  const colega = (await postJson('/auth/register', { username: 'leitor', password: '123456' })).data;
  const [sala, outra] = (await getJson('/rooms', autora.token)).data;
  const a = await connectClient(autora.token);
  const b = await connectClient(colega.token);
  try {
    for (const socket of [a, b]) await emitWithAck(socket, 'room:join', { roomId: sala.id });
    const { message } = await emitWithAck(a, 'message:send', { content: 'Antes' });
    const editar = (socket, content, messageId = message.id) =>
      emitWithAck(socket, 'message:edit', { messageId, content });
    assert.ok((await editar(b, 'De outra pessoa')).error);
    assert.ok((await editar(a, '  ')).error);
    assert.ok((await editar(a, 'a'.repeat(501))).error);
    const sticker = await emitWithAck(a, 'message:send', { tipo: 'figurinha', stickerId: 'foguete' });
    assert.ok((await editar(a, 'Texto', sticker.message.id)).error);
    await emitWithAck(a, 'room:join', { roomId: outra.id });
    assert.ok((await editar(a, 'De outra sala')).error);
    await emitWithAck(a, 'room:join', { roomId: sala.id });

    const eventos = [a, b].map((socket) => waitForEvent(socket, 'message:edited'));
    const texto = 'b'.repeat(500);
    assert.ok((await editar(a, texto)).ok);
    const [propria, recebida] = await Promise.all(eventos);
    assert.deepEqual(propria, recebida);
    assert.equal(recebida.id, message.id);
    assert.equal(recebida.room_id, sala.id);
    assert.equal(recebida.content, texto);
    assert.ok(recebida.edited_at);

    const historico = (await getJson(`/rooms/${sala.id}/messages`, colega.token)).data;
    const salva = historico.find((m) => m.id === message.id);
    assert.equal(salva.content, texto);
    assert.equal(salva.edited_at, recebida.edited_at);
  } finally {
    a.disconnect();
    b.disconnect();
  }
});
