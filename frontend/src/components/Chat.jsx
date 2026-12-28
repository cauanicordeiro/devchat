// components/Chat.jsx - Mensagens, citações, reações, figurinhas, áudio e composer
import { useEffect, useRef, useState } from 'react';
import api from '../services/api';
import { handlePublico } from '../services/handle';
import { FIGURINHAS, EMOJIS, EMOJIS_REACAO, figurinhaPorId } from '../figurinhas';

const LIMITE_MENSAGEM = 1000;
const CONTADOR_ALERTA_A_PARTIR_DE = 900;
const AUDIO_MAX_SEGUNDOS = 60;

function formatTime(iso) {
  const date = new Date(`${iso.replace(' ', 'T')}Z`);
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

function formatDuracao(segundos) {
  const s = Math.max(0, Math.round(segundos || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Player de voz: busca o áudio com o token (a rota exige login) e toca via blob
function AudioPlayer({ url, duracao }) {
  const [src, setSrc] = useState(null);
  const [tocando, setTocando] = useState(false);
  const [erro, setErro] = useState(false);
  const [querTocar, setQuerTocar] = useState(false);
  const audioRef = useRef(null);

  // O <audio> fica sempre montado (ref estável). Quando o blob chega,
  // tenta tocar; se o iOS recusar por falta de gesto, o botão segue em
  // play e o próximo toque toca de forma síncrona.
  useEffect(() => {
    if (src && querTocar) {
      audioRef.current?.play().catch(() => {});
      setQuerTocar(false);
    }
  }, [src, querTocar]);

  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);

  async function alternar() {
    if (!src) {
      try {
        const { data } = await api.get(url, { responseType: 'blob' });
        setQuerTocar(true);
        setSrc(URL.createObjectURL(data));
      } catch {
        setErro(true);
      }
      return;
    }
    if (tocando) audioRef.current?.pause();
    else audioRef.current?.play().catch(() => {});
  }

  return (
    <span className="audio-player">
      <button type="button" className="audio-btn" onClick={alternar} aria-label={tocando ? 'Pausar áudio' : 'Ouvir áudio'}>
        {tocando ? '⏸' : '▶'}
      </button>
      <span className="audio-barra" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></span>
      <span className="audio-duracao">{erro ? 'erro' : formatDuracao(duracao)}</span>
      <audio
        ref={audioRef}
        src={src || undefined}
        preload="none"
        playsInline
        onPlay={() => setTocando(true)}
        onPause={() => setTocando(false)}
        onEnded={() => setTocando(false)}
      />
    </span>
  );
}

function EditorMensagem({ message, onEdit, fechar }) {
  const [texto, setTexto] = useState(message.content);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const invalido = !texto.trim() || texto.length > 500 || texto.trim() === message.content;

  async function salvar(event) {
    event.preventDefault();
    if (invalido || salvando) return;
    setSalvando(true);
    try {
      await onEdit(message.id, texto.trim());
      fechar();
    } catch (err) {
      setErro(err.message);
      setSalvando(false);
    }
  }

  return (
    <form className="editor-mensagem" onSubmit={salvar} onClick={(e) => e.stopPropagation()}>
      <textarea
        autoFocus
        aria-label="Editar texto da mensagem"
        maxLength={500}
        value={texto}
        disabled={salvando}
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape') fechar(); }}
      />
      <small>{texto.length}/500</small>
      <button type="button" disabled={salvando} onClick={fechar}>Cancelar</button>
      <button type="submit" disabled={invalido || salvando}>Salvar</button>
      {erro && <span role="alert">{erro}</span>}
    </form>
  );
}

export default function Chat({ room, messages, typingUsers, onlineCount, currentUser, onSend, onEdit, onReact, onUploadAudio, onTypingChange, onVerPerfil }) {
  const [draft, setDraft] = useState('');
  const [editando, setEditando] = useState(null);
  const [respostaId, setRespostaId] = useState(null);
  const respondendo = respostaId ? messages.find((m) => m.id === respostaId) : null;
  const [painel, setPainel] = useState(null); // 'emoji' | 'figurinhas' | null
  const [acoesAbertas, setAcoesAbertas] = useState(null); // id da mensagem com ações visíveis
  const [destacada, setDestacada] = useState(null);
  const [gravando, setGravando] = useState(false);
  const [tempoGravacao, setTempoGravacao] = useState(0);
  const [erroAudio, setErroAudio] = useState('');
  const typingTimer = useRef(null);
  const campoRef = useRef(null);
  const gravadorRef = useRef(null);
  const chunksRef = useRef([]);
  const timerGravacaoRef = useRef(null);
  const tempoGravacaoRef = useRef(0);
  const cancelarGravacaoRef = useRef(false);

  const listRef = useRef(null);
  const pertoDoFimRef = useRef(true);
  const [novasAbaixo, setNovasAbaixo] = useState(0);

  function aoRolar() {
    const el = listRef.current;
    if (!el) return;
    pertoDoFimRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 140;
    if (pertoDoFimRef.current) setNovasAbaixo(0);
  }

  function irParaOFim() {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setNovasAbaixo(0);
  }

  function irParaMensagem(id) {
    const el = listRef.current?.querySelector(`[data-msg-id="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setDestacada(id);
    setTimeout(() => setDestacada(null), 1600);
  }

  const ultima = messages[messages.length - 1];
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    const minha = ultima && ultima.user_id === currentUser.id;
    // Só desce sozinho se a pessoa já está perto do fim ou se a mensagem é dela:
    // quem está lendo o histórico não é puxado para baixo.
    if (pertoDoFimRef.current || minha) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else if (ultima) {
      setNovasAbaixo((n) => n + 1);
    }
  }, [ultima?.id, ultima?.user_id, currentUser.id]);

  useEffect(() => {
    setEditando(null);
    setRespostaId(null);
    setPainel(null);
    setAcoesAbertas(null);
  }, [room.id]);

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
    onSend({ content: text, tipo: 'texto', replyTo: respondendo });
    setDraft('');
    setRespostaId(null);
    setPainel(null);
    if (campoRef.current) campoRef.current.style.height = 'auto';
    clearTimeout(typingTimer.current);
    onTypingChange(false);
  }

  function inserirEmoji(emoji) {
    const campo = campoRef.current;
    if (!campo) {
      setDraft((d) => d + emoji);
      return;
    }
    const inicio = campo.selectionStart ?? draft.length;
    const fim = campo.selectionEnd ?? draft.length;
    const novo = draft.slice(0, inicio) + emoji + draft.slice(fim);
    setDraft(novo.slice(0, LIMITE_MENSAGEM));
    requestAnimationFrame(() => {
      campo.focus();
      const pos = inicio + emoji.length;
      campo.setSelectionRange(pos, pos);
    });
  }

  function enviarFigurinha(fig) {
    onSend({ tipo: 'figurinha', stickerId: fig.id, replyTo: respondendo });
    setRespostaId(null);
    setPainel(null);
  }

  async function iniciarGravacao() {
    setErroAudio('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setErroAudio('Seu navegador não suporta gravar áudio aqui.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
        .find((m) => MediaRecorder.isTypeSupported(m));
      const gravador = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      chunksRef.current = [];
      cancelarGravacaoRef.current = false;
      gravador.ondataavailable = (e) => { if (e.data.size) chunksRef.current.push(e.data); };
      gravador.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        clearInterval(timerGravacaoRef.current);
        setGravando(false);
        const duracao = tempoGravacaoRef.current;
        if (cancelarGravacaoRef.current || duracao < 1) return;
        const blob = new Blob(chunksRef.current, { type: gravador.mimeType || 'audio/webm' });
        try {
          const url = await onUploadAudio(blob);
          onSend({ tipo: 'audio', audioUrl: url, audioDuracao: Math.min(duracao, AUDIO_MAX_SEGUNDOS), replyTo: respondendo });
          setRespostaId(null);
        } catch {
          setErroAudio('Não consegui enviar o áudio. Tenta de novo?');
        }
      };
      gravadorRef.current = gravador;
      tempoGravacaoRef.current = 0;
      setTempoGravacao(0);
      setGravando(true);
      gravador.start();
      timerGravacaoRef.current = setInterval(() => {
        tempoGravacaoRef.current += 1;
        setTempoGravacao(tempoGravacaoRef.current);
        if (tempoGravacaoRef.current >= AUDIO_MAX_SEGUNDOS) gravadorRef.current?.stop();
      }, 1000);
    } catch {
      setErroAudio('Não consegui acessar o microfone. Confere a permissão do navegador.');
    }
  }

  function pararGravacao(cancelar) {
    cancelarGravacaoRef.current = cancelar;
    gravadorRef.current?.stop();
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
        <span className="online-chip"><span className="presence-dot" />{onlineCount} online</span>
      </header>

      <div className="message-list" ref={listRef} onScroll={aoRolar}>
        {messages.length === 0 && (
          <p className="empty-state">Nenhuma mensagem por aqui ainda. Manda a primeira! 👋</p>
        )}
        {messages.map((message, i) => {
          const mine = message.user_id === currentUser.id;
          const anterior = messages[i - 1];
          const agrupada = anterior
            && anterior.user_id === message.user_id
            && anterior.tipo === 'texto' && message.tipo === 'texto'
            && !message.reply_to
            && (new Date(`${message.created_at.replace(' ', 'T')}Z`) - new Date(`${anterior.created_at.replace(' ', 'T')}Z`)) < 5 * 60 * 1000;
          const figurinha = message.tipo === 'figurinha' ? figurinhaPorId(message.sticker_id) : null;
          return (
            <article
              key={message.id}
              data-msg-id={message.id}
              className={`message ${mine ? 'mine' : ''} ${agrupada ? 'grouped' : ''} ${destacada === message.id ? 'destacada' : ''}`}
              onClick={() => setAcoesAbertas((atual) => (atual === message.id ? null : message.id))}
            >
              {!agrupada && (
                <header>
                  <button
                    type="button"
                    className="autor-botao"
                    onClick={(e) => { e.stopPropagation(); onVerPerfil?.(message.username); }}
                    aria-label={`Ver perfil de ${message.nome_exibicao || handlePublico(message.username)}`}
                  >
                    <strong>{message.nome_exibicao || handlePublico(message.username)}</strong>
                  </button>
                  <time>{formatTime(message.created_at)}</time>
                </header>
              )}
              {message.reply_to && (
                <button type="button" className="citacao" onClick={(e) => { e.stopPropagation(); irParaMensagem(message.reply_to.id); }}>
                  <strong>{message.reply_to.nome_exibicao || handlePublico(message.reply_to.username)}</strong>
                  <span>{message.reply_to.trecho}</span>
                </button>
              )}
              {message.tipo === 'figurinha' && figurinha ? (
                <span className="figurinha" role="img" aria-label={`Figurinha: ${figurinha.label}`}>{figurinha.glyph}</span>
              ) : message.tipo === 'audio' ? (
                <AudioPlayer url={message.audio_url} duracao={message.audio_duracao} />
              ) : editando === message.id ? (
                <EditorMensagem
                  message={message}
                  onEdit={onEdit}
                  fechar={() => setEditando((id) => id === message.id ? null : id)}
                />
              ) : (
                <p>
                  {message.content}
                  {message.edited_at && <small className="editada">editada</small>}
                  {mine && message.id > 0 && (
                    <button
                      type="button"
                      className="editar-mensagem"
                      title="Editar mensagem"
                      aria-label="Editar mensagem"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAcoesAbertas(null);
                        setEditando(message.id);
                      }}
                    >✎</button>
                  )}
                </p>
              )}
              {message.reactions?.length > 0 && (
                <div className="reacoes">
                  {message.reactions.map((r) => (
                    <button
                      key={r.emoji}
                      type="button"
                      className={`reacao ${r.users.includes(currentUser.id) ? 'minha' : ''}`}
                      onClick={(e) => { e.stopPropagation(); onReact(message.id, r.emoji); }}
                      aria-label={`Reagir com ${r.emoji} (${r.count})`}
                    >
                      {r.emoji} {r.count}
                    </button>
                  ))}
                </div>
              )}
              {acoesAbertas === message.id && message.id > 0 && (
                <div className="msg-acoes" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => { setRespostaId(message.id); setAcoesAbertas(null); campoRef.current?.focus(); }}
                  >
                    ↩ Responder
                  </button>
                  <span className="msg-acoes-sep" aria-hidden="true" />
                  {EMOJIS_REACAO.map((emoji) => (
                    <button key={emoji} type="button" onClick={() => { onReact(message.id, emoji); setAcoesAbertas(null); }} aria-label={`Reagir com ${emoji}`}>
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
        <div />
      </div>

      {novasAbaixo > 0 && (
        <button type="button" className="new-messages-pill" onClick={irParaOFim}>
          {novasAbaixo} {novasAbaixo === 1 ? 'mensagem nova' : 'mensagens novas'} ↓
        </button>
      )}

      <div className="typing-indicator" aria-live="polite">
        {typingLabel && (
          <>
            <span className="typing-dots"><i /><i /><i /></span>
            {typingLabel}
          </>
        )}
      </div>

      {respondendo && (
        <div className="respondendo-barra">
          <span>
            Respondendo a <strong>{respondendo.nome_exibicao || handlePublico(respondendo.username)}</strong>:{' '}
            {respondendo.tipo === 'figurinha' ? 'Figurinha' : respondendo.tipo === 'audio' ? 'Mensagem de voz' : String(respondendo.content || '').slice(0, 60)}
          </span>
          <button type="button" onClick={() => setRespostaId(null)} aria-label="Cancelar resposta">✕</button>
        </div>
      )}

      {painel === 'emoji' && (
        <div className="painel-emojis" role="group" aria-label="Emojis">
          {EMOJIS.map((emoji) => (
            <button key={emoji} type="button" onClick={() => inserirEmoji(emoji)} aria-label={`Emoji ${emoji}`}>{emoji}</button>
          ))}
        </div>
      )}

      {painel === 'figurinhas' && (
        <div className="painel-figurinhas" role="group" aria-label="Figurinhas">
          {FIGURINHAS.map((fig) => (
            <button key={fig.id} type="button" onClick={() => enviarFigurinha(fig)} aria-label={`Enviar figurinha ${fig.label}`}>
              <span aria-hidden="true">{fig.glyph}</span>
              <small>{fig.label}</small>
            </button>
          ))}
        </div>
      )}

      {erroAudio && <p className="audio-erro" role="alert">{erroAudio}</p>}

      {gravando ? (
        <div className="gravando-barra">
          <span className="gravando-ponto" aria-hidden="true" />
          <span>Gravando… {formatDuracao(tempoGravacao)} / {formatDuracao(AUDIO_MAX_SEGUNDOS)}</span>
          <button type="button" className="btn-ghost" onClick={() => pararGravacao(true)}>Cancelar</button>
          <button type="button" className="btn-primary" onClick={() => pararGravacao(false)}>Enviar áudio</button>
        </div>
      ) : (
        <form className="composer" onSubmit={handleSubmit}>
          <button
            type="button"
            className="composer-btn"
            onClick={() => setPainel((p) => (p === 'emoji' ? null : 'emoji'))}
            aria-label="Abrir emojis"
          >
            😊
          </button>
          <button
            type="button"
            className="composer-btn"
            onClick={() => setPainel((p) => (p === 'figurinhas' ? null : 'figurinhas'))}
            aria-label="Abrir figurinhas"
          >
            🧸
          </button>
          <div className="composer-campo">
            <textarea
              ref={campoRef}
              value={draft}
              onChange={handleChange}
              onKeyDown={aoTeclar}
              placeholder={`Mensagem em #${room.slug}`}
              maxLength={LIMITE_MENSAGEM}
              rows={1}
              aria-label="Mensagem"
            />
            {draft.length > 0 && (
              <span className={`char-count ${draft.length >= CONTADOR_ALERTA_A_PARTIR_DE ? 'char-count-alerta' : ''}`}>
                {draft.length}/{LIMITE_MENSAGEM}
              </span>
            )}
          </div>
          {draft.trim() ? (
            <button className="btn-primary" type="submit">
              Enviar
            </button>
          ) : (
            <button type="button" className="composer-btn mic" onClick={iniciarGravacao} aria-label="Gravar áudio">
              🎙️
            </button>
          )}
        </form>
      )}
    </main>
  );
}
