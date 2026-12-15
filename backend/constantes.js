// backend/constantes.js - Listas fechadas de figurinhas e reações
// Figurinhas são um pacote fechado (sem upload de imagem): o cliente só pode
// enviar ids desta lista, e o servidor valida. O frontend tem a mesma lista
// com os desenhos (frontend/src/figurinhas.js) — manter as duas em sincronia.
const FIGURINHAS = [
  'bug', 'deploy', 'cafe', 'coracao', 'fogo', 'olhos', 'derretendo', 'palhaco',
  'bruxinha', 'foguete', 'pensando', 'chorando', 'rindo', 'aplauso', 'joinha',
  'musculo', 'sono', 'dinheiro', 'gato', 'codigo', 'ok', 'nao', 'amei', 'surpresa',
];

const EMOJIS_REACAO = ['❤️', '😂', '😮', '😢', '😡', '👍', '🔥', '👀'];

module.exports = { FIGURINHAS, EMOJIS_REACAO };
