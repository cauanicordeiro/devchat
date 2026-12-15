// figurinhas.js - Pacote fechado de figurinhas + emojis do seletor
// Os ids precisam existir também no backend (backend/constantes.js),
// que valida cada envio. Nada de upload de imagem: só este pacote.
export const FIGURINHAS = [
  { id: 'bug', glyph: '🐛', label: 'Bug' },
  { id: 'deploy', glyph: '🚀', label: 'Deploy' },
  { id: 'cafe', glyph: '☕', label: 'Café' },
  { id: 'coracao', glyph: '💛', label: 'Coração' },
  { id: 'fogo', glyph: '🔥', label: 'Fogo' },
  { id: 'olhos', glyph: '👀', label: 'Olhos' },
  { id: 'derretendo', glyph: '🫠', label: 'Derretendo' },
  { id: 'palhaco', glyph: '🤡', label: 'Palhaço' },
  { id: 'bruxinha', glyph: '🧹', label: 'Bruxinha' },
  { id: 'foguete', glyph: '🛸', label: 'Foguete' },
  { id: 'pensando', glyph: '🤔', label: 'Pensando' },
  { id: 'chorando', glyph: '😭', label: 'Chorando' },
  { id: 'rindo', glyph: '😂', label: 'Rindo' },
  { id: 'aplauso', glyph: '👏', label: 'Aplauso' },
  { id: 'joinha', glyph: '👍', label: 'Joinha' },
  { id: 'musculo', glyph: '💪', label: 'Força' },
  { id: 'sono', glyph: '😴', label: 'Sono' },
  { id: 'dinheiro', glyph: '💸', label: 'Dinheiro' },
  { id: 'gato', glyph: '🐱', label: 'Gato' },
  { id: 'codigo', glyph: '💻', label: 'Código' },
  { id: 'ok', glyph: '✅', label: 'Ok' },
  { id: 'nao', glyph: '🚫', label: 'Não' },
  { id: 'amei', glyph: '🥰', label: 'Amei' },
  { id: 'surpresa', glyph: '😱', label: 'Surpresa' },
];

export const figurinhaPorId = (id) => FIGURINHAS.find((f) => f.id === id);

export const EMOJIS_REACAO = ['❤️', '😂', '😮', '😢', '😡', '👍', '🔥', '👀'];

export const EMOJIS = [
  '😀', '😂', '🤣', '😊', '😍', '🥰', '😎', '🤔', '🫠', '😴',
  '😭', '😱', '🥳', '🤯', '😴', '🙄', '😬', '🤡', '👀', '🙏',
  '👍', '👏', '💪', '🔥', '💛', '❤️', '✨', '🎉', '🚀', '💻',
  '🐛', '☕', '🍕', '⚡', '🧠', '💡', '📌', '✅', '❌', '⚠️',
  '🐱', '🌙', '☀️', '🎮', '🎧', '📚', '💸', '🏆',
];
