// services/socket.js - Conexão Socket.io autenticada com JWT
import { io } from 'socket.io-client';
import { API_URL } from './api';

let socket = null;
let pararPresenca = null;

// Avisa o servidor se a tela está visível e manda um pulso a cada 20s
// enquanto está. Sem isso, o servidor só enxerga "socket conectado" e
// segura o push de quem fechou o app ou só trocou de aplicativo.
function iniciarPresenca() {
  const avisarVisibilidade = () => {
    if (socket) {
      socket.emit('presenca:visibilidade', {
        visivel: document.visibilityState === 'visible',
      });
    }
  };
  const pulso = setInterval(() => {
    if (socket && document.visibilityState === 'visible') {
      socket.emit('presenca:pulso');
    }
  }, 20000);

  document.addEventListener('visibilitychange', avisarVisibilidade);
  if (socket) socket.on('connect', avisarVisibilidade);
  avisarVisibilidade();

  return () => {
    clearInterval(pulso);
    document.removeEventListener('visibilitychange', avisarVisibilidade);
  };
}

export function connectSocket(token) {
  if (pararPresenca) pararPresenca();
  if (socket) socket.disconnect();
  socket = io(API_URL, { auth: { token } });
  pararPresenca = iniciarPresenca();
  return socket;
}

export function disconnectSocket() {
  if (pararPresenca) {
    pararPresenca();
    pararPresenca = null;
  }
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function getSocket() {
  return socket;
}
