// App.jsx - Estado global: sessão, salas, mensagens, presença e digitação
import { useCallback, useEffect, useRef, useState } from 'react';
import api from './services/api';
import { connectSocket, disconnectSocket } from './services/socket';
import Auth from './components/Auth';
import Sidebar from './components/Sidebar';
import Chat from './components/Chat';
import Perfil from './components/Perfil';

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
  const [naoLidas, setNaoLidas] = useState({}); // roomId -> mensagens novas em salas não abertas
  const [connected, setConnected] = useState(false);
  const [tema, setTema] = useState(temaInicial);
  const [perfilAberto, setPerfilAberto] = useState(null); // username do perfil aberto

  useEffect(() => { aplicarTema(tema); }, [tema]);
  useEffect(() => { roomsRef.current = rooms; }, [rooms]);

  // Toque numa notificação com o app aberto: o service worker pede a sala.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const aoReceber = (event) => {
      if (event.data?.tipo !== 'abrir-sala') return;
      const sala = roomsRef.current.find((r) => r.id === event.data.salaId);
      if (sala) selectRoom(sala);
    };
    navigator.serviceWorker.addEventListener('message', aoReceber);
    return () => navigator.serviceWorker.removeEventListener('message', aoReceber);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const alternarTema = useCallback(() => {
    setTema((atual) => (atual === 'dark' ? 'light' : 'dark'));
  }, []);
  const socketRef = useRef(null);
  const roomsRef = useRef([]);
  const activeRoomRef = useRef(null);
  const cacheRef = useRef(new Map()); // roomId -> mensagens (histórico instantâneo ao voltar)
  const pendentesRef = useRef([]); // envios aguardando reconexão (nunca somem)

  function mesclar(roomId, novas) {
    const atuais = cacheRef.current.get(roomId) || [];
    const porId = new Map(atuais.map((m) => [m.id, m]));
    for (const m of novas) {
      if (m.id > 0) {
        // confirma a versão otimista equivalente, se houver
        for (const [id, antiga] of porId) {
          if (id < 0 && antiga.user_id === m.user_id && antiga.content === m.content) porId.delete(id);
        }
      }
      // O histórico solicitado antes da edição pode chegar depois dela.
      const atual = porId.get(m.id);
      if (atual?.edited_at && (!m.edited_at || m.edited_at < atual.edited_at)) {
        porId.set(m.id, { ...m, content: atual.content, edited_at: atual.edited_at });
      } else {
        porId.set(m.id, m);
      }
    }
    const lista = [...porId.values()].sort((x, y) => (x.id > 0 && y.id > 0 ? x.id - y.id : 0));
    cacheRef.current.set(roomId, lista);
    if (activeRoomRef.current?.id === roomId) setMessages(lista);
    return lista;
  }

  const handleAuth = useCallback((token, user) => {
    localStorage.setItem('devchat:token', token);
    localStorage.setItem('devchat:user', JSON.stringify(user));
    setSession({ token, user });
  }, []);

  // Sessões antigas guardaram o usuário sem nome de exibição (e algumas
  // com o e-mail inteiro como username): busca o perfil uma vez ao abrir
  // e atualiza a sessão com nome e handle público, sem pedir login de novo.
  const usernameSessao = session?.user?.username;
  useEffect(() => {
    if (!usernameSessao) return undefined;
    let ativo = true;
    api.get(`/perfil/${encodeURIComponent(usernameSessao)}`)
      .then(({ data }) => {
        if (!ativo) return;
        setSession((atual) => {
          if (!atual || atual.user.username !== usernameSessao) return atual;
          if ((atual.user.nome_exibicao || '') === (data.nome_exibicao || '')
            && atual.user.username === data.username) return atual;
          const user = { ...atual.user, username: data.username, nome_exibicao: data.nome_exibicao || '' };
          localStorage.setItem('devchat:user', JSON.stringify(user));
          return { ...atual, user };
        });
      })
      .catch(() => {});
    return () => { ativo = false; };
  }, [usernameSessao]);

  const handlePerfilSalvo = useCallback((perfil) => {
    setSession((atual) => {
      if (!atual || atual.user.id !== perfil.id) return atual;
      const user = { ...atual.user, username: perfil.username, nome_exibicao: perfil.nome_exibicao || '' };
      localStorage.setItem('devchat:user', JSON.stringify(user));
      return { ...atual, user };
    });
  }, []);

  const handleLogout = useCallback(() => {
    // Revoga a sessão no servidor (o token para de valer lá também);
    // se a rede falhar, o logout local acontece do mesmo jeito.
    // O token vai explícito no header: o interceptor do axios lê o
    // localStorage de forma assíncrona, depois da remoção abaixo.
    const token = localStorage.getItem('devchat:token');
    if (token) {
      api.post('/auth/logout', {}, { headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
    }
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
      // Lista de salas sempre fresca: quem estava conectado antes de uma sala
      // nascer (ou com o app em segundo plano) enxerga as salas novas
      api.get('/rooms')
        .then(({ data }) => setRooms(data))
        .catch(() => {});
      // Reconexão: o servidor esquece a sala na queda — reentrar e recarregar o histórico
      const sala = activeRoomRef.current;
      if (sala) {
        socket.emit('room:join', { roomId: sala.id }, (ack) => {
          if (ack?.users) setOnlineUsers(ack.users);
          // Reenvia o que ficou pendente durante a queda (ex.: restart do servidor)
          const pendentes = pendentesRef.current.splice(0);
          for (const p of pendentes) {
            socket.emit('message:send', p.payload, (resposta) => {
              if (resposta?.error) {
                const lista = (cacheRef.current.get(p.roomId) || []).filter((m) => m.id !== p.tempId);
                cacheRef.current.set(p.roomId, lista);
                if (activeRoomRef.current?.id === p.roomId) setMessages(lista);
              }
            });
          }
        });
        api.get(`/rooms/${sala.id}/messages`)
          .then(({ data }) => mesclar(sala.id, data))
          .catch(() => {});
      }
    });
    socket.on('disconnect', () => setConnected(false));

    socket.on('message:new', (message) => {
      mesclar(message.room_id, [message]);
      if (message.room_id !== activeRoomRef.current?.id && message.user_id !== session.user.id) {
        setNaoLidas((prev) => ({ ...prev, [message.room_id]: (prev[message.room_id] || 0) + 1 }));
      }
    });

    socket.on('message:edited', (edit) => {
      const lista = (cacheRef.current.get(edit.room_id) || []).map((m) => {
        if (m.id === edit.id) return { ...m, ...edit };
        if (m.reply_to?.id === edit.id) {
          return { ...m, reply_to: { ...m.reply_to, trecho: edit.content.slice(0, 80) } };
        }
        return m;
      });
      cacheRef.current.set(edit.room_id, lista);
      if (activeRoomRef.current?.id === edit.room_id) setMessages(lista);
    });

    socket.on('reaction:update', ({ messageId, reactions }) => {
      const sala = activeRoomRef.current;
      if (!sala) return;
      const lista = (cacheRef.current.get(sala.id) || []).map((m) =>
        m.id === messageId ? { ...m, reactions } : m);
      cacheRef.current.set(sala.id, lista);
      setMessages(lista);
    });

    socket.on('room:new', (room) => {
      setRooms((prev) => (prev.some((r) => r.id === room.id) ? prev : [...prev, room]));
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
        roomsRef.current = data;
        if (data.length > 0) {
          // Chegou por notificação push (?sala=N): abre direto naquela sala.
          const daNotificacao = Number(new URLSearchParams(window.location.search).get('sala'));
          if (daNotificacao) {
            window.history.replaceState(null, '', window.location.pathname);
          }
          const salva = Number(localStorage.getItem('devchat:sala'));
          selectRoom(
            data.find((r) => r.id === daNotificacao)
            || data.find((r) => r.id === salva)
            || data[0],
          );
        }
      })
      .catch(() => handleLogout());

    const aoVoltar = () => {
      if (document.visibilityState === 'visible') {
        api.get('/rooms').then(({ data }) => setRooms(data)).catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', aoVoltar);

    return () => {
      document.removeEventListener('visibilitychange', aoVoltar);
      disconnectSocket();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const selectRoom = useCallback(async (room) => {
    activeRoomRef.current = room;
    localStorage.setItem('devchat:sala', String(room.id));
    setActiveRoom(room);
    setNaoLidas((prev) => ({ ...prev, [room.id]: 0 }));
    // Mostra o que já temos na hora; o histórico fresco mescla por cima
    setMessages(cacheRef.current.get(room.id) || []);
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
      mesclar(room.id, data);
    } catch {
      // uma segunda tentativa rápida antes de desistir do histórico
      try {
        const { data } = await api.get(`/rooms/${room.id}/messages`);
        mesclar(room.id, data);
      } catch {
        // histórico indisponível: a sala continua utilizável em tempo real
      }
    }
  }, []);

  const createRoom = useCallback(async (name, description) => {
    const { data } = await api.post('/rooms', { name, description });
    setRooms((prev) => (prev.some((r) => r.id === data.id) ? prev : [...prev, data]));
    selectRoom(data);
    return data;
  }, [selectRoom]);

  // payload: { content?, tipo?, stickerId?, audioUrl?, audioDuracao?, replyTo? }
  // replyTo é a mensagem citada (objeto) para a prévia otimista; o servidor recebe o id.
  const sendMessage = useCallback((payload) => {
    const roomId = activeRoomRef.current?.id;
    const envio = {
      content: payload.content || '',
      tipo: payload.tipo || 'texto',
      stickerId: payload.stickerId || undefined,
      audioUrl: payload.audioUrl || undefined,
      audioDuracao: payload.audioDuracao || undefined,
      replyToId: payload.replyTo?.id > 0 ? payload.replyTo.id : undefined,
    };
    // Otimista: a mensagem aparece na hora e é confirmada quando o servidor ecoa
    const temp = {
      id: -Date.now(),
      room_id: roomId,
      user_id: session.user.id,
      username: session.user.username,
      nome_exibicao: session.user.nome_exibicao || '',
      content: envio.content,
      tipo: envio.tipo,
      sticker_id: envio.stickerId || null,
      audio_url: envio.audioUrl || null,
      audio_duracao: envio.audioDuracao || null,
      reply_to: payload.replyTo
        ? {
            id: payload.replyTo.id,
            username: payload.replyTo.username,
            nome_exibicao: payload.replyTo.nome_exibicao || '',
            trecho: payload.replyTo.tipo === 'figurinha'
              ? 'Figurinha'
              : payload.replyTo.tipo === 'audio'
                ? 'Mensagem de voz'
                : String(payload.replyTo.content || '').slice(0, 80),
          }
        : null,
      reactions: [],
      created_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
    };
    mesclar(roomId, [temp]);
    const socket = socketRef.current;
    if (!socket || !socket.connected) {
      // Sem conexão agora: guarda para enviar assim que reconectar e reentrar na sala
      pendentesRef.current.push({ payload: envio, roomId, tempId: temp.id });
      return;
    }
    socket.emit('message:send', envio, (ack) => {
      if (ack?.error) {
        if (ack.error.includes('Entre em uma sala')) {
          // Servidor reiniciou e esqueceu a sala: reentra e reenvia uma vez
          pendentesRef.current.push({ payload: envio, roomId, tempId: temp.id });
          socket.emit('room:join', { roomId }, () => {
            const pendentes = pendentesRef.current.splice(0);
            for (const p of pendentes) socket.emit('message:send', p.payload);
          });
          return;
        }
        const lista = (cacheRef.current.get(roomId) || []).filter((m) => m.id !== temp.id);
        cacheRef.current.set(roomId, lista);
        if (activeRoomRef.current?.id === roomId) setMessages(lista);
      } else if (ack?.message) {
        // Troca a versão otimista pela confirmada (o eco message:new dedupa por id)
        const semTemp = (cacheRef.current.get(roomId) || []).filter((m) => m.id !== temp.id);
        cacheRef.current.set(roomId, semTemp);
        mesclar(roomId, [ack.message]);
      }
    });
  }, [session]);

  const editMessage = useCallback(async (messageId, content) => {
    const socket = socketRef.current;
    if (!socket?.connected) throw new Error('Sem conexão. Tente novamente.');
    const resposta = await socket.timeout(8000).emitWithAck('message:edit', { messageId, content })
      .catch(() => { throw new Error('Edição não confirmada. Tente novamente.'); });
    if (resposta.error) throw new Error(resposta.error);
  }, []);

  const reactToMessage = useCallback((messageId, emoji) => {
    socketRef.current?.emit('reaction:toggle', { messageId, emoji });
  }, []);

  const uploadAudio = useCallback(async (blob) => {
    const { data } = await api.post('/audio', blob, {
      headers: { 'Content-Type': blob.type || 'audio/webm' },
    });
    return data.url;
  }, []);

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
        onCreateRoom={createRoom}
        onlineUsers={onlineUsers}
        naoLidas={naoLidas}
        currentUser={session.user}
        onLogout={handleLogout}
        onVerPerfil={setPerfilAberto}
      />
      {activeRoom ? (
        <Chat
          room={activeRoom}
          messages={messages}
          typingUsers={typingUsers}
          onlineCount={onlineUsers.length}
          currentUser={session.user}
          onSend={sendMessage}
          onEdit={editMessage}
          onReact={reactToMessage}
          onUploadAudio={uploadAudio}
          onTypingChange={handleTypingChange}
          onVerPerfil={setPerfilAberto}
        />
      ) : (
        <main className="chat">
          <p className="empty-state">{connected ? 'Carregando salas...' : 'Conectando...'}</p>
        </main>
      )}
      {perfilAberto && (
        <Perfil
          username={perfilAberto}
          currentUser={session.user}
          onClose={() => setPerfilAberto(null)}
          onSalvo={handlePerfilSalvo}
        />
      )}
    </div>
  );
}
