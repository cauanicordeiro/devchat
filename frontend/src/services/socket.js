// services/socket.js - Conexão Socket.io autenticada com JWT
import { io } from 'socket.io-client';
import { API_URL } from './api';

let socket = null;

export function connectSocket(token) {
  if (socket) socket.disconnect();
  socket = io(API_URL, { auth: { token } });
  return socket;
}

export function disconnectSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

export function getSocket() {
  return socket;
}
