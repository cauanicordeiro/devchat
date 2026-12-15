// components/Chat.jsx - Área de mensagens, indicador de digitação e composer
import { useEffect, useRef, useState } from 'react';

function formatTime(iso) {
  const date = new Date(`${iso.replace(' ', 'T')}Z`);
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export default function Chat({ room, messages, typingUsers, currentUser, onSend, onTypingChange }) {
  const [draft, setDraft] = useState('');
  const bottomRef = useRef(null);
  const typingTimer = useRef(null);

  const listRef = useRef(null);
  const pertoDoFimRef = useRef(true);

  function aoRolar() {
    const el = listRef.current;
    if (!el) return;
    pertoDoFimRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
  }

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const ultima = messages[messages.length - 1];
    const minha = ultima && ultima.user_id === currentUser.id;
    // Só desce sozinho se a pessoa já está perto do fim ou se a mensagem é dela:
    // quem está lendo o histórico não é puxado para baixo.
    if (pertoDoFimRef.current || minha) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    }
  }, [messages, currentUser.id]);

  const campoRef = useRef(null);

  function aoTeclar(event) {
    // No celular o Return quebra linha (envia só no botão); no desktop, Enter envia e Shift+Enter quebra linha
    const toque = window.matchMedia('(pointer: coarse)').matches;
    if (event.key === 'Enter' && !event.shiftKey && !toque) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  function handleChange(event) {
    setDraft(event.target.value);
    const campo = event.target;
    campo.style.height = 'auto';
    campo.style.height = `${Math.min(campo.scrollHeight, 120)}px`;
    onTypingChange(true);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => onTypingChange(false), 1500);
  }

  function handleSubmit(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    onSend(text);
    setDraft('');
    if (campoRef.current) campoRef.current.style.height = 'auto';
    clearTimeout(typingTimer.current);
    onTypingChange(false);
  }

  const typingLabel = typingUsers.length === 1
    ? `${typingUsers[0]} está digitando...`
    : typingUsers.length > 1
      ? `${typingUsers.join(', ')} estão digitando...`
      : '';

  return (
    <main className="chat">
      <header className="chat-header">
        <h2><span className="room-hash">#</span>{room.slug}</h2>
        <p>{room.description}</p>
      </header>

      <div className="message-list" ref={listRef} onScroll={aoRolar}>
        {messages.length === 0 && (
          <p className="empty-state">Nenhuma mensagem por aqui ainda. Manda a primeira! 👋</p>
        )}
        {messages.map((message) => {
          const mine = message.user_id === currentUser.id;
          return (
            <article key={message.id} className={`message ${mine ? 'mine' : ''}`}>
              <header>
                <strong>{message.username}</strong>
                <time>{formatTime(message.created_at)}</time>
              </header>
              <p>{message.content}</p>
            </article>
          );
        })}
        <div ref={bottomRef} />
      </div>

      <div className="typing-indicator" aria-live="polite">
        {typingLabel && (
          <>
            <span className="typing-dots"><i /><i /><i /></span>
            {typingLabel}
          </>
        )}
      </div>

      <form className="composer" onSubmit={handleSubmit}>
        <textarea
          ref={campoRef}
          value={draft}
          onChange={handleChange}
          onKeyDown={aoTeclar}
          placeholder={`Mensagem em #${room.slug}`}
          maxLength={1000}
          rows={1}
          aria-label="Mensagem"
        />
        <button className="btn-primary" type="submit" disabled={!draft.trim()}>
          Enviar
        </button>
      </form>
    </main>
  );
}
