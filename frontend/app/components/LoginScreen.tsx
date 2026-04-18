'use client';

import { useState } from 'react';

interface Props {
  onAuthed: (email: string) => void;
}

type Mode = 'login' | 'register';

export default function LoginScreen({ onAuthed }: Props) {
  const [mode,     setMode]     = useState<Mode>('login');
  const [email,    setEmail]    = useState('');
  const [password, setPassword] = useState('');
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState('');
  const [notice,   setNotice]   = useState('');

  const switchMode = (next: Mode) => {
    setMode(next);
    setError('');
    setNotice('');
  };

  const handleLogin = async () => {
    const res = await fetch('http://localhost:8000/api/auth/login', {
      method:      'POST',
      credentials: 'include',
      headers:     { 'Content-Type': 'application/json' },
      body:        JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      if (res.status === 401) throw new Error('Invalid email or password');
      if (res.status === 429) throw new Error('Too many attempts — wait a minute');
      throw new Error(`Login failed (${res.status})`);
    }
    const data = await res.json();
    onAuthed(data.email || email);
  };

  const handleRegister = async () => {
    const res = await fetch('http://localhost:8000/api/auth/register', {
      method:      'POST',
      credentials: 'include',
      headers:     { 'Content-Type': 'application/json' },
      body:        JSON.stringify({ email, password }),
    });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.detail || ''; } catch { /* ignore */ }
      if (res.status === 429) throw new Error('Too many attempts — wait a minute');
      throw new Error(detail || `Register failed (${res.status})`);
    }
    // Auto-login right after registration
    await handleLogin();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    if (mode === 'register' && password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    setLoading(true);
    setError('');
    setNotice('');
    try {
      if (mode === 'login') await handleLogin();
      else                  await handleRegister();
    } catch (e: any) {
      setError(e.message || 'Something went wrong. Is the backend running?');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-screen">
      <div className="bg-orb bg-orb-1" />
      <div className="bg-orb bg-orb-2" />
      <div className="bg-orb bg-orb-3" />

      <form className="login-card" onSubmit={handleSubmit}>
        <div className="login-logo-ring">⚡</div>
        <h1 className="login-title">DiagramAI</h1>
        <p className="login-subtitle">
          {mode === 'login' ? 'Sign in to continue' : 'Create your account'}
        </p>

        <div className="login-tabs">
          <button
            type="button"
            className={`login-tab ${mode === 'login' ? 'login-tab--active' : ''}`}
            onClick={() => switchMode('login')}
            disabled={loading}
          >Sign in</button>
          <button
            type="button"
            className={`login-tab ${mode === 'register' ? 'login-tab--active' : ''}`}
            onClick={() => switchMode('register')}
            disabled={loading}
          >Sign up</button>
        </div>

        <input
          type="email"
          className="login-input"
          placeholder="Email"
          value={email}
          onChange={e => setEmail(e.target.value)}
          disabled={loading}
          autoComplete="email"
          autoFocus
          suppressHydrationWarning
        />
        <input
          type="password"
          className="login-input"
          placeholder={mode === 'register' ? 'Password (min 8 chars)' : 'Password'}
          value={password}
          onChange={e => setPassword(e.target.value)}
          disabled={loading}
          autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
          suppressHydrationWarning
        />

        <button
          type="submit"
          className="btn-primary login-btn"
          disabled={loading || !email || !password}
        >
          {loading
            ? <><span className="spinner" style={{ width: 14, height: 14 }} /> Please wait…</>
            : (mode === 'login' ? '🔒 Sign in' : '✨ Create account')}
        </button>

        {error  && <div className="login-error">⚠️ {error}</div>}
        {notice && <div className="login-hint">{notice}</div>}

        <div className="login-foot">
          🔒 Each account keeps its own private papers. Session stored in an HTTP-only cookie for 7 days.
        </div>
      </form>
    </div>
  );
}
