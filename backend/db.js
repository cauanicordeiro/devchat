// backend/db.js - Conexão SQLite, criação de tabelas e seed das salas
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
require('dotenv').config();

// Em ambientes serverless/container (Vercel, Hugging Face) só /tmp é gravável
const isEphemeralEnv = Boolean(process.env.VERCEL || process.env.HF_SPACE_ID);
const dbPath = process.env.DB_PATH || (isEphemeralEnv ? '/tmp/devchat.db' : path.join(__dirname, 'devchat.db'));

const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('Erro ao conectar com SQLite:', err.message);
  } else {
    console.log('SQLite conectado com sucesso!');
    initializeDatabase();
  }
});

// As queries aguardam a inicialização terminar (importante no cold start)
let resolveReady;
const ready = new Promise((resolve) => { resolveReady = resolve; });

const DEFAULT_ROOMS = [
  { slug: 'geral', name: 'Geral', description: 'Conversa livre da comunidade dev' },
  { slug: 'javascript', name: 'JavaScript', description: 'JS, TypeScript, Node e frameworks' },
  { slug: 'java', name: 'Java', description: 'Java, Spring e ecossistema JVM' },
  { slug: 'carreira', name: 'Carreira', description: 'Vagas, entrevistas e crescimento profissional' },
  { slug: 'duvidas', name: 'Dúvidas', description: 'Travou em algo? Pergunta aqui' },
];

function initializeDatabase() {
  db.serialize(() => {
    // Chaves estrangeiras ligadas: nada de mensagem/reação órfã no banco.
    db.run('PRAGMA foreign_keys = ON');
    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS rooms (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        slug TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    db.run('CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, id)');

    // Colunas do perfil (bio, stacks, LinkedIn, avatar) — adiciona só se faltar.
    const colunasPerfil = [
      ['bio', "TEXT NOT NULL DEFAULT ''"],
      ['stacks', "TEXT NOT NULL DEFAULT ''"],
      ['linkedin', "TEXT NOT NULL DEFAULT ''"],
      ['avatar_emoji', "TEXT NOT NULL DEFAULT ''"],
      ['nome_exibicao', "TEXT NOT NULL DEFAULT ''"],
      // Revogação de sessão: logout incrementa e mata todos os tokens antigos.
      ['token_version', 'INTEGER NOT NULL DEFAULT 0'],
    ];
    db.all('PRAGMA table_info(users)', (err, colunas) => {
      const existentes = new Set(err ? [] : colunas.map((c) => c.name));
      colunasPerfil
        .filter(([nome]) => !existentes.has(nome))
        .forEach(([nome, tipo]) => {
          db.run(`ALTER TABLE users ADD COLUMN ${nome} ${tipo}`);
        });
    });

    // Colunas novas (resposta citada, figurinha, áudio) — adiciona só se faltar.
    // O ready só resolve depois das alterações, para nenhuma query chegar antes.
    const colunasNovas = [
      ['tipo', "TEXT NOT NULL DEFAULT 'texto'"],
      ['reply_to_id', 'INTEGER'],
      ['edited_at', 'DATETIME'],
      ['sticker_id', 'TEXT'],
      ['audio_url', 'TEXT'],
      ['audio_duracao', 'INTEGER'],
    ];
    db.all('PRAGMA table_info(messages)', (err, colunas) => {
      const existentes = new Set(err ? [] : colunas.map((c) => c.name));
      const faltantes = colunasNovas.filter(([nome]) => !existentes.has(nome));
      let pendentes = faltantes.length;
      const concluir = () => {
        pendentes -= 1;
        if (pendentes <= 0) semearSalas();
      };
      if (pendentes === 0) semearSalas();
      faltantes.forEach(([nome, tipo]) => {
        db.run(`ALTER TABLE messages ADD COLUMN ${nome} ${tipo}`, concluir);
      });
    });

    db.run(`
      CREATE TABLE IF NOT EXISTS reactions (
        message_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        emoji TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (message_id, user_id, emoji),
        FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Push: configurações do servidor (ex.: chaves VAPID geradas no 1º boot)
    db.run(`
      CREATE TABLE IF NOT EXISTS configuracoes (
        chave TEXT PRIMARY KEY,
        valor TEXT NOT NULL
      )
    `);

    // Push: uma assinatura por aparelho/navegador de cada usuário
    db.run(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        endpoint TEXT UNIQUE NOT NULL,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);
    db.run('CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id)');

    // Áudio: cada upload tem dono (só o dono pode enviar o arquivo no chat)
    db.run(`
      CREATE TABLE IF NOT EXISTS audio_uploads (
        arquivo TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // Salas ganham criador (teto por pessoa além do teto global)
    db.all('PRAGMA table_info(rooms)', (err, colunas) => {
      const existentes = new Set(err ? [] : colunas.map((c) => c.name));
      if (!existentes.has('created_by')) {
        db.run('ALTER TABLE rooms ADD COLUMN created_by INTEGER');
      }
    });

    // Username único sem diferenciar caixa (se já houver duplicado antigo,
    // o índice não entra e o cadastro continua barrando via COLLATE NOCASE)
    db.run('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_nocase ON users(username COLLATE NOCASE)', (err) => {
      if (err) console.warn('Índice NOCASE de username não criado:', err.message);
    });

    function semearSalas() {
      // Seed das salas temáticas (idempotente)
      const stmt = db.prepare('INSERT OR IGNORE INTO rooms (slug, name, description) VALUES (?, ?, ?)');
      DEFAULT_ROOMS.forEach((room) => stmt.run(room.slug, room.name, room.description));
      stmt.finalize(() => {
        console.log('Banco inicializado com as salas temáticas.');
        resolveReady();
      });
    }
  });
}

// Helpers promisificados sobre o sqlite3 (callback-based)
const run = (sql, params = []) => ready.then(() => new Promise((resolve, reject) => {
  db.run(sql, params, function (err) {
    if (err) reject(err);
    else resolve({ lastID: this.lastID, changes: this.changes });
  });
}));

const get = (sql, params = []) => ready.then(() => new Promise((resolve, reject) => {
  db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row)));
}));

const all = (sql, params = []) => ready.then(() => new Promise((resolve, reject) => {
  db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
}));

module.exports = { db, ready, run, get, all };
