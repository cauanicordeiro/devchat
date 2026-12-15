// App.jsx - Estado global: sessão, salas, mensagens, presença e digitação
import { useCallback, useEffect, useRef, useState } from 'react';
import api from './services/api';
import { connectSocket, disconnectSocket } from './services/socket';
import Auth from './components/Auth';
import Sidebar from './components/Sidebar';
import Chat from './components/Chat';

function loadSession() {
  const token = localStorage.getItem('devchat:token');
  const user = localStorage.getItem('devchat:user');
  return token && user ? { token, user: JSON.parse(user) } : null;
}


function temaInicial() {
  const salvo = localStorage.getItem('devchat:tema');
  if (salvo === 'light' || salvo === 'dark') return salvo;
  const hora = new Date().getHours();
  return hora >= 6 && hora < 18 ? 'light' : 'dark';
}

function aplicarTema(tema) {
  document.documentElement.setAttribute('data-theme', tema);
  localStorage.setItem('devchat:tema', tema);
}

export default function App() {
  const [session, setSession] = useState(loadSession);
  const [rooms, setRooms] = useState([]);
  const [activeRoom, setActiveRoom] = useState(null);
  const [messages, setMessages] = useState([]);
  const [onlineUsers, setOnlineUsers] = useState([]);
  const [typingUsers, setTypingUsers] = useState([]);
  const [connected, setConnected] = useState(false);
  const [tema, setTema] = useState(temaInicial);

  useEffect(() => { aplicarTema(tema); }, [tema]);

  const alternarTema = useCallback(() => {
    setTema((atual) => (atual === 'dark' ? 'light' : 'dark'));
  }, []);
  const socketRef = useRef(null);
  const activeRoomRef = useRef(null);

  const handleAuth = useCallback((token, user) => {
    localStorage.setItem('devchat:token', token);
    localStorage.setItem('devchat:user', JSON.stringify(user));
    setSession({ token, user });
  }, []);

  const handleLogout = useCallback(() => {
    localStorage.removeItem('devchat:token');
    localStorage.removeItem('devchat:user');
    disconnectSocket();
    setSession(null);
    setRooms([]);
    setActiveRoom(null);
    setMessages([]);
  }, []);

  // Conecta o socket e carrega as salas ao autenticar
  useEffect(() => {
    if (!session) return undefined;

    const socket = connectSocket(session.token);
    socketRef.current = socket;

    socket.on('connect', () => {
      setConnected(true);
      // Reconexão: o servidor esquece a sala na queda — reentrar e recarregar o histórico
      const sala = activeRoomRef.current;
      if (sala) {
        socket.emit('room:join', { roomId: sala.id }, (ack) => {
          if (ack?.users) setOnlineUsers(ack.users);
        });
        api.get(`/rooms/${sala.id}/messages`)
          .then(({ data }) => { if (activeRoomRef.current?.id === sala.id) setMessages(data); })
          .catch(() => {});
      }
    });
    socket.on('disconnect', () => setConnected(false));

    socket.on('message:new', (message) => {
      if (message.room_id !== activeRoomRef.current?.id) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === message.id)) return prev;
        // Troca a versão otimista (id temporário negativo) pela confirmada
        const idx = prev.findIndex((m) => m.id < 0 && m.user_id === message.user_id && m.content === message.content);
        if (idx >= 0) {
          const copia = [...prev];
          copia[idx] = message;
          return copia;
        }
        return [...prev, message];
      });
    });

    socket.on('presence:update', ({ roomId, users }) => {
      if (roomId === activeRoomRef.current?.id) setOnlineUsers(users);
    });

    socket.on('typing:update', ({ roomId, user, typing }) => {
      if (roomId !== activeRoomRef.current?.id || user.id === session.user.id) return;
      setTypingUsers((prev) => {
        if (typing) return prev.includes(user.username) ? prev : [...prev, user.username];
        return prev.filter((name) => name !== user.username);
      });
    });

    api.get('/rooms')
      .then(({ data }) => {
        setRooms(data);
        if (data.length > 0) selectRoom(data[0]);
      })
      .catch(() => handleLogout());

    return () => disconnectSocket();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const selectRoom = useCallback(async (room) => {
    activeRoomRef.current = room;
    setActiveRoom(room);
    setMessages([]);
    setOnlineUsers([]);
    setTypingUsers([]);

    const socket = socketRef.current;
    if (socket) {
      socket.emit('room:join', { roomId: room.id }, (ack) => {
        if (ack?.users) setOnlineUsers(ack.users);
      });
    }

    try {
      const { data } = await api.get(`/rooms/${room.id}/messages`);
      if (activeRoomRef.current?.id === room.id) setMessages(data);
    } catch {
      // histórico indisponível: a sala continua utilizável em tempo real
    }
  }, []);

  const sendMessage = useCallback((content) => {
    // Otimista: a mensagem aparece na hora e é confirmada quando o servidor ecoa
    const temp = {
      id: -Date.now(),
      room_id: activeRoomRef.current?.id,
      user_id: session.user.id,
      username: session.user.username,
      content,
      created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    };
    setMessages((prev) => [...prev, temp]);
    socketRef.current?.emit('message:send', { content }, (ack) => {
      if (ack?.error) {
        setMessages((prev) => prev.filter((m) => m.id !== temp.id));
      }
    });
  }, [session]);

  const handleTypingChange = useCallback((typing) => {
    socketRef.current?.emit(typing ? 'typing:start' : 'typing:stop');
  }, []);

  if (!session) {
    return <Auth onAuth={handleAuth} tema={tema} onAlternarTema={alternarTema} />;
  }

  return (
    <div className="layout">
      <Sidebar tema={tema} onAlternarTema={alternarTema}
        rooms={rooms}
        activeRoomId={activeRoom?.id}
        onSelectRoom={selectRoom}
        onlineUsers={onlineUsers}
        currentUser={session.user}
        onLogout={handleLogout}
      />
      {activeRoom ? (
        <Chat
          room={activeRoom}
          messages={messages}
          typingUsers={typingUsers}
          currentUser={session.user}
          onSend={sendMessage}
          onTypingChange={handleTypingChange}
        />
      ) : (
        <main className="chat">
          <p className="empty-state">{connected ? 'Carregando salas...' : 'Conectando...'}</p>
        </main>
      )}
    </div>
  );
}
