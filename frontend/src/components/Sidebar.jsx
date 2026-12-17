// components/Sidebar.jsx - Salas temáticas e usuários online
import { useState } from 'react';
import Notificacoes from './Notificacoes';
import { handlePublico } from '../services/handle';

export default function Sidebar({ rooms, activeRoomId, onSelectRoom, onCreateRoom, onlineUsers, naoLidas = {}, currentUser, onLogout, tema, onAlternarTema, onVerPerfil }) {
  const [criando, setCriando] = useState(false);
  const [menuAberto, setMenuAberto] = useState(false);
  const [nome, setNome] = useState('');
  const [descricao, setDescricao] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);

  async function enviarSala(event) {
    event.preventDefault();
    setErro('');
    setEnviando(true);
    try {
      await onCreateRoom(nome.trim(), descricao.trim());
      setNome('');
      setDescricao('');
      setCriando(false);
    } catch (err) {
      setErro(err.response?.data?.error || 'Não deu para criar a sala agora. Tenta de novo?');
    } finally {
      setEnviando(false);
    }
  }
  function selecionarSala(room) {
    setMenuAberto(false);
    onSelectRoom(room);
  }

  return (
    <>
      <header className="topbar-mobile">
        <button
          type="button"
          className="menu-botao"
          onClick={() => setMenuAberto(true)}
          aria-label="Abrir menu de salas"
          aria-expanded={menuAberto}
        >
          ☰
        </button>
        <span className="topbar-marca">
          <span className="brand-mark">{'</>'}</span>
          <span className="topbar-titulo">DevChat<span style={{ color: 'var(--accent)' }}>_</span></span>
        </span>
      </header>
      {menuAberto && <div className="drawer-overlay" onClick={() => setMenuAberto(false)} aria-hidden="true" />}
      <aside className={`sidebar ${menuAberto ? 'aberta' : ''}`}>
        <button
          type="button"
          className="drawer-fechar"
          onClick={() => setMenuAberto(false)}
          aria-label="Fechar menu de salas"
        >
          ✕
        </button>
        <div className="brand">
          <span className="brand-mark">{'</>'}</span>
          <h1>DevChat<span style={{ color: 'var(--accent)' }}>_</span></h1>
        </div>

        <nav className="room-list" aria-label="Salas">
          <h2>Salas</h2>
          {rooms.map((room) => (
            <button
              key={room.id}
              className={`room-item ${room.id === activeRoomId ? 'active' : ''}`}
              onClick={() => selecionarSala(room)}
              title={room.description}
            >
            <span className="room-hash">#</span>
            <span className="room-name">{room.slug}</span>
            {naoLidas[room.id] > 0 && (
              <span className="unread-badge" aria-label={`${naoLidas[room.id]} mensagens novas`}>
                {naoLidas[room.id] > 9 ? '9+' : naoLidas[room.id]}
              </span>
            )}
          </button>
        ))}
        <button
          type="button"
          className="room-item room-new"
          onClick={() => setCriando((v) => !v)}
          aria-expanded={criando}
        >
          <span className="room-hash">+</span>
          <span className="room-name">nova sala</span>
        </button>
      </nav>

      {criando && (
        <form className="new-room" onSubmit={enviarSala}>
          <input
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder="Nome da sala (ex.: python)"
            maxLength={30}
            required
            aria-label="Nome da sala"
          />
          <input
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            placeholder="Descrição (opcional)"
            maxLength={120}
            aria-label="Descrição da sala"
          />
          {erro && <p className="auth-error">{erro}</p>}
          <button className="btn-primary" type="submit" disabled={enviando || nome.trim().length < 3}>
            {enviando ? 'Criando...' : 'Criar sala'}
          </button>
        </form>
      )}

      <section className="online-list" aria-label="Usuários online">
        <h2>Online nesta sala — {onlineUsers.length}</h2>
        {onlineUsers.map((user) => (
          <button
            key={user.id}
            type="button"
            className="online-user online-user-botao"
            onClick={() => { setMenuAberto(false); onVerPerfil?.(user.username); }}
            aria-label={`Ver perfil de ${user.nome_exibicao || handlePublico(user.username)}`}
          >
            <span className="presence-dot" />
            <span>{user.nome_exibicao || handlePublico(user.username)}</span>
            {user.id === currentUser.id && <span className="you-badge">você</span>}
          </button>
        ))}
      </section>

      <footer className="sidebar-footer">
        <button
          type="button"
          className="current-user current-user-botao"
          onClick={() => { setMenuAberto(false); onVerPerfil?.(currentUser.username); }}
          aria-label="Ver meu perfil"
          title={`@${handlePublico(currentUser.username)}`}
        >
          <span className="current-user-nome">
            {currentUser.nome_exibicao || handlePublico(currentUser.username)}
          </span>
          <span className="current-user-arroba">@{handlePublico(currentUser.username)}</span>
        </button>
        <button className="btn-ghost" onClick={onLogout}>Sair</button>
      </footer>
      <Notificacoes />
          <button type="button" className="tema-toggle" onClick={onAlternarTema} aria-label="Alternar tema claro e escuro" style={{ margin: '0.4rem' }}>
        {tema === 'dark' ? '☀️' : '🌙'}<span className="tema-texto"> {tema === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>
      </button>
      <p className="criado-por">criado por <strong>caucode_</strong> 💛</p>
      </aside>
    </>
  );
}
