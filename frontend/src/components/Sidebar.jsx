// components/Sidebar.jsx - Salas temáticas e usuários online
export default function Sidebar({ rooms, activeRoomId, onSelectRoom, onlineUsers, currentUser, onLogout, tema, onAlternarTema }) {
  return (
    <aside className="sidebar">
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
            onClick={() => onSelectRoom(room)}
            title={room.description}
          >
            <span className="room-hash">#</span>
            <span className="room-name">{room.slug}</span>
          </button>
        ))}
      </nav>

      <section className="online-list" aria-label="Usuários online">
        <h2>Online nesta sala — {onlineUsers.length}</h2>
        {onlineUsers.map((user) => (
          <div key={user.id} className="online-user">
            <span className="presence-dot" />
            <span>{user.username}</span>
            {user.id === currentUser.id && <span className="you-badge">você</span>}
          </div>
        ))}
      </section>

      <footer className="sidebar-footer">
        <span className="current-user">@{currentUser.username}</span>
        <button className="btn-ghost" onClick={onLogout}>Sair</button>
      </footer>
          <button type="button" className="tema-toggle" onClick={onAlternarTema} aria-label="Alternar tema claro e escuro" style={{ margin: '0.4rem' }}>
        {tema === 'dark' ? '☀️' : '🌙'}<span className="tema-texto"> {tema === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>
      </button>
      <p className="criado-por">criado por <strong>caucode_</strong> 💛</p>
    </aside>
  );
}
