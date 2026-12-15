// components/Auth.jsx - Tela de login/cadastro
import { useState } from 'react';
import api from '../services/api';

export default function Auth({ onAuth, tema, onAlternarTema }) {
  const [mode, setMode] = useState('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const path = mode === 'login' ? '/auth/login' : '/auth/register';
      const { data } = await api.post(path, { username: username.trim(), password });
      onAuth(data.token, data.user);
    } catch (err) {
      if (!err.response) {
        setError('O servidor está acordando (ele dorme quando fica sem uso). Aguarde uns segundos e tente de novo.');
      } else {
        setError(err.response?.data?.error || 'Não foi possível conectar ao servidor');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="auth-card" onSubmit={handleSubmit}>
        <div className="brand">
          <span className="brand-mark">{'</>'}</span>
          <h1>DevChat<span style={{ color: 'var(--accent)' }}>_</span></h1>
        </div>
        <p className="auth-subtitle">Chat em tempo real para quem vive de código.</p>

        <label>
          Usuário
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="seu-usuario"
            autoComplete="username"
            required
          />
        </label>

        <label>
          Senha
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            required
          />
        </label>

        {error && <p className="auth-error">{error}</p>}

        <button className="btn-primary" type="submit" disabled={loading}>
          {loading ? 'Aguarde...' : mode === 'login' ? 'Entrar' : 'Criar conta'}
        </button>

        <button
          className="btn-link"
          type="button"
          onClick={() => {
            setMode(mode === 'login' ? 'register' : 'login');
            setError('');
          }}
        >
          {mode === 'login' ? 'Ainda não tem conta? Cadastre-se' : 'Já tem conta? Faça login'}
        </button>
              </form>
        <p className="criado-por" style={{ textAlign: 'center' }}>criado por <strong>caucode_</strong> 💛</p>
        <div style={{ textAlign: 'center', marginTop: '0.6rem' }}>
          <button type="button" className="tema-toggle" onClick={onAlternarTema} aria-label="Alternar tema claro e escuro">
            {tema === 'dark' ? '☀️ Tema claro' : '🌙 Tema escuro'}
          </button>
        </div>
    </div>
  );
}
