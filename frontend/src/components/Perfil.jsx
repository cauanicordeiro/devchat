// components/Perfil.jsx - Tela de perfil: bio, stacks, LinkedIn e avatar
import { useEffect, useState } from 'react';
import api from '../services/api';
import { handlePublico } from '../services/handle';

const AVATARES = ['🦊', '🐱', '🐶', '🦉', '🐙', '🚀', '⚡', '🔥', '💻', '☕', '🌙', '⭐', '🎧', '🐸', '🦄', '🤖'];

function iniciais(username) {
  const limpo = String(username || '?').replace(/[^a-zA-Z0-9]/g, '');
  return (limpo.slice(0, 2) || '?').toUpperCase();
}

function desde(data) {
  if (!data) return '';
  const d = new Date(`${String(data).replace(' ', 'T')}Z`);
  return d.toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' });
}

export default function Perfil({ username, currentUser, onClose, onSalvo }) {
  const [perfil, setPerfil] = useState(null);
  const [erro, setErro] = useState('');
  const [editando, setEditando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [form, setForm] = useState({ nome_exibicao: '', bio: '', stacks: '', linkedin: '', avatar_emoji: '' });

  // Compara pelo id quando o perfil já carregou: sessão antiga pode
  // guardar o e-mail inteiro enquanto o perfil já vem com o handle.
  const meuPerfil = Boolean(currentUser && (perfil
    ? perfil.id === currentUser.id
    : handlePublico(username) === handlePublico(currentUser.username)));

  useEffect(() => {
    let ativo = true;
    api.get(`/perfil/${encodeURIComponent(username)}`)
      .then(({ data }) => {
        if (!ativo) return;
        setPerfil(data);
        setForm({
          nome_exibicao: data.nome_exibicao || '',
          bio: data.bio || '',
          stacks: (data.stacks || []).join(', '),
          linkedin: data.linkedin || '',
          avatar_emoji: data.avatar_emoji || '',
        });
      })
      .catch(() => { if (ativo) setErro('Não deu para carregar esse perfil agora.'); });
    return () => { ativo = false; };
  }, [username]);

  async function salvar(event) {
    event.preventDefault();
    setErro('');
    setSalvando(true);
    try {
      const { data } = await api.put('/perfil', form);
      setPerfil(data);
      onSalvo?.(data);
      setEditando(false);
    } catch (err) {
      setErro(err.response?.data?.error || 'Não deu para salvar agora. Tenta de novo?');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="perfil-overlay" role="dialog" aria-modal="true" aria-label={`Perfil de ${handlePublico(username)}`} onClick={onClose}>
      <div className="perfil-card" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="perfil-fechar" onClick={onClose} aria-label="Fechar perfil">✕</button>
        {!perfil && !erro && <p className="empty-state">Carregando perfil...</p>}
        {erro && !perfil && <p className="auth-error">{erro}</p>}
        {perfil && (
          <>
            <div className="perfil-topo">
              <span className="perfil-avatar" aria-hidden="true">
                {perfil.avatar_emoji || iniciais(perfil.username)}
              </span>
              <div>
                <h2>{perfil.nome_exibicao || `@${handlePublico(perfil.username)}`}</h2>
                {perfil.nome_exibicao && <p className="perfil-arroba">@{handlePublico(perfil.username)}</p>}
                <p className="perfil-desde">na comunidade desde {desde(perfil.created_at)}</p>
              </div>
            </div>

            {!editando && (
              <>
                {perfil.bio
                  ? <p className="perfil-bio">{perfil.bio}</p>
                  : <p className="perfil-bio perfil-vazio">{meuPerfil ? 'Você ainda não escreveu uma bio.' : 'Sem bio por enquanto.'}</p>}
                {perfil.stacks.length > 0 && (
                  <div className="perfil-stacks" aria-label="Stacks">
                    {perfil.stacks.map((s) => <span key={s} className="stack-chip">{s}</span>)}
                  </div>
                )}
                {perfil.linkedin && (
                  <a className="btn-primary perfil-linkedin" href={perfil.linkedin} target="_blank" rel="noopener noreferrer">
                    Ver LinkedIn
                  </a>
                )}
                {meuPerfil && (
                  <button type="button" className="btn-ghost perfil-editar" onClick={() => setEditando(true)}>
                    Editar meu perfil
                  </button>
                )}
              </>
            )}

            {editando && (
              <form className="perfil-form" onSubmit={salvar}>
                <label>
                  Nome de exibição
                  <input
                    value={form.nome_exibicao}
                    onChange={(e) => setForm((f) => ({ ...f, nome_exibicao: e.target.value }))}
                    maxLength={40}
                    placeholder="Como você quer aparecer no chat"
                  />
                </label>
                <label>
                  Avatar
                  <span className="avatar-opcoes">
                    <button
                      type="button"
                      className={`avatar-opcao ${form.avatar_emoji === '' ? 'ativa' : ''}`}
                      onClick={() => setForm((f) => ({ ...f, avatar_emoji: '' }))}
                      aria-label="Avatar com iniciais"
                    >
                      {iniciais(perfil.username)}
                    </button>
                    {AVATARES.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        className={`avatar-opcao ${form.avatar_emoji === emoji ? 'ativa' : ''}`}
                        onClick={() => setForm((f) => ({ ...f, avatar_emoji: emoji }))}
                        aria-label={`Avatar ${emoji}`}
                      >
                        {emoji}
                      </button>
                    ))}
                  </span>
                </label>
                <label>
                  Bio
                  <textarea
                    value={form.bio}
                    onChange={(e) => setForm((f) => ({ ...f, bio: e.target.value }))}
                    maxLength={240}
                    rows={3}
                    placeholder="Conta um pouco de você pra comunidade"
                  />
                </label>
                <label>
                  Stacks (separadas por vírgula, até 8)
                  <input
                    value={form.stacks}
                    onChange={(e) => setForm((f) => ({ ...f, stacks: e.target.value }))}
                    maxLength={200}
                    placeholder="React, Node, PostgreSQL"
                  />
                </label>
                <label>
                  LinkedIn
                  <input
                    value={form.linkedin}
                    onChange={(e) => setForm((f) => ({ ...f, linkedin: e.target.value }))}
                    maxLength={200}
                    placeholder="linkedin.com/in/seu-perfil"
                    inputMode="url"
                  />
                </label>
                {erro && <p className="auth-error">{erro}</p>}
                <div className="perfil-acoes">
                  <button type="button" className="btn-ghost" onClick={() => setEditando(false)}>Cancelar</button>
                  <button type="submit" className="btn-primary" disabled={salvando}>
                    {salvando ? 'Salvando...' : 'Salvar perfil'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
