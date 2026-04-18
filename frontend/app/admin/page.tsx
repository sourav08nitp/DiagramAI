'use client';

import { useCallback, useEffect, useState } from 'react';

const API = 'http://localhost:8000';
const REFRESH_MS = 10_000;

interface SystemUsage {
  used:      number;
  limit:     number;
  remaining: number;
  percent:   number;
  locked:    boolean;
  resets_at: string;
}

interface UserRow {
  id:               number;
  email:            string;
  registered_at:    string;
  tokens_today:     number;
  tokens_all_time:  number;
  uploads_today:    number;
  uploads_all_time: number;
}

interface Totals {
  users:             number;
  tokens_today:      number;
  tokens_all_time:   number;
  uploads_today:     number;
  uploads_all_time:  number;
  orphan_tokens:     number;
}

interface Stats {
  system_usage: SystemUsage;
  totals:       Totals;
  users:        UserRow[];
}

function fmt(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2).replace(/\.?0+$/, '') + 'M';
  if (n >= 1_000)     return (n / 1_000).toFixed(1).replace(/\.0$/, '') + 'k';
  return n.toLocaleString();
}

function formatDate(iso: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    return d.toLocaleString();
  } catch {
    return iso;
  }
}

export default function AdminPage() {
  const [authed,     setAuthed]     = useState<boolean | null>(null);
  const [configured, setConfigured] = useState<boolean>(true);
  const [password,   setPassword]   = useState('');
  const [loginErr,   setLoginErr]   = useState('');
  const [loggingIn,  setLoggingIn]  = useState(false);
  const [stats,      setStats]      = useState<Stats | null>(null);
  const [loadErr,    setLoadErr]    = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  // Check admin session on mount
  useEffect(() => {
    fetch(`${API}/api/admin/me`, { credentials: 'include' })
      .then(r => r.ok ? r.json() : { authenticated: false, password_configured: true })
      .then(data => {
        setAuthed(!!data.authenticated);
        setConfigured(!!data.password_configured);
      })
      .catch(() => setAuthed(false));
  }, []);

  const fetchStats = useCallback(async () => {
    setRefreshing(true);
    const startedAt = Date.now();
    try {
      const res = await fetch(`${API}/api/admin/stats`, {
        credentials: 'include',
        cache:       'no-store',
      });
      if (res.status === 401) { setAuthed(false); return; }
      if (!res.ok) throw new Error(`Stats failed (${res.status})`);
      const data = await res.json();
      setStats(data);
      setLastUpdated(new Date());
      setLoadErr('');
    } catch (e: any) {
      setLoadErr(e.message || 'Failed to load stats');
    } finally {
      // Keep the spinner visible for at least 400ms so users see feedback
      const elapsed = Date.now() - startedAt;
      const remaining = Math.max(0, 400 - elapsed);
      setTimeout(() => setRefreshing(false), remaining);
    }
  }, []);

  useEffect(() => {
    if (authed !== true) return;
    fetchStats();
    const id = setInterval(fetchStats, REFRESH_MS);
    return () => clearInterval(id);
  }, [authed, fetchStats]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return;
    setLoggingIn(true);
    setLoginErr('');
    try {
      const res = await fetch(`${API}/api/admin/login`, {
        method:      'POST',
        credentials: 'include',
        headers:     { 'Content-Type': 'application/json' },
        body:        JSON.stringify({ password }),
      });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.json())?.detail || ''; } catch { /* ignore */ }
        if (res.status === 401) throw new Error(detail || 'Invalid admin password');
        if (res.status === 429) throw new Error('Too many attempts — wait a minute');
        if (res.status === 500) { setConfigured(false); throw new Error(detail || 'Admin disabled on server'); }
        throw new Error(detail || `Login failed (${res.status})`);
      }
      setAuthed(true);
      setPassword('');
    } catch (e: any) {
      setLoginErr(e.message || 'Login failed. Is the backend running?');
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      await fetch(`${API}/api/admin/logout`, { method: 'POST', credentials: 'include' });
    } catch { /* ignore */ }
    setAuthed(false);
    setStats(null);
  };

  // ── Loading
  if (authed === null) {
    return (
      <div className="admin-root admin-loading">
        <div className="bg-orb bg-orb-1" />
        <div className="bg-orb bg-orb-2" />
        <div className="bg-orb bg-orb-3" />
        <div className="spinner" style={{ width: 32, height: 32 }} />
      </div>
    );
  }

  // ── Login
  if (!authed) {
    return (
      <div className="login-screen">
        <div className="bg-orb bg-orb-1" />
        <div className="bg-orb bg-orb-2" />
        <div className="bg-orb bg-orb-3" />

        <form className="login-card" onSubmit={handleLogin}>
          <div className="login-logo-ring" style={{ background: 'linear-gradient(135deg, rgba(239,68,68,0.28), rgba(234,179,8,0.22))', borderColor: 'rgba(239,68,68,0.4)' }}>🛡️</div>
          <h1 className="login-title">Admin</h1>
          <p className="login-subtitle">Restricted dashboard — enter the admin password</p>

          <input
            type="password"
            className="login-input"
            placeholder="Admin password"
            value={password}
            onChange={e => setPassword(e.target.value)}
            disabled={loggingIn || !configured}
            autoFocus
            suppressHydrationWarning
          />

          <button
            type="submit"
            className="btn-primary login-btn"
            disabled={loggingIn || !password || !configured}
          >
            {loggingIn
              ? <><span className="spinner" style={{ width: 14, height: 14 }} /> Signing in…</>
              : '🛡️ Enter dashboard'}
          </button>

          {loginErr && <div className="login-error">⚠️ {loginErr}</div>}
          {!configured && (
            <div className="login-hint">
              Admin dashboard is disabled. Set <code>ADMIN_PASSWORD</code> in <code>backend/.env</code> and restart the backend.
            </div>
          )}

          <div className="login-foot">
            🛡️ Separate from user accounts. Read-only access to token usage.
          </div>
        </form>
      </div>
    );
  }

  // ── Dashboard
  const sys = stats?.system_usage;
  const t   = stats?.totals;
  const percent = sys?.percent ?? 0;
  const barState = percent >= 100 ? 'full' : percent >= 80 ? 'warn' : 'ok';

  return (
    <div className="admin-root">
      <div className="bg-orb bg-orb-1" />
      <div className="bg-orb bg-orb-2" />
      <div className="bg-orb bg-orb-3" />

      <header className="admin-header">
        <div className="admin-brand">
          <div className="admin-brand-logo">🛡️</div>
          <div>
            <h1 className="admin-brand-title">DiagramAI · Admin</h1>
            <p className="admin-brand-sub">Read-only view · auto-refreshes every 10s</p>
          </div>
        </div>
        <div className="admin-header-right">
          {lastUpdated && (
            <span className="admin-last-updated" title={lastUpdated.toISOString()}>
              Last updated <strong>{lastUpdated.toLocaleTimeString()}</strong>
            </span>
          )}
          <button className="btn-ghost" onClick={fetchStats} disabled={refreshing}>
            {refreshing ? '⏳ Refreshing…' : '↻ Refresh now'}
          </button>
          <button className="btn-ghost" onClick={handleLogout}>🔒 Sign out</button>
        </div>
      </header>

      {loadErr && <div className="sys-locked-banner">⚠️ {loadErr}</div>}

      <main className="admin-body">
        {/* ── System usage card ── */}
        <section className="admin-card admin-card--hero">
          <div className="admin-card-head">
            <span className="admin-card-title">⚡ System token budget — today</span>
            {sys && (
              <span className={`admin-status admin-status--${barState}`}>
                {sys.locked ? 'LOCKED' : barState === 'warn' ? 'CAUTION' : 'OK'}
              </span>
            )}
          </div>

          <div className="admin-budget-numbers">
            <div className="admin-budget-used">
              <strong>{sys ? fmt(sys.used) : '…'}</strong>
              <span>tokens used</span>
            </div>
            <div className="admin-budget-sep">/</div>
            <div className="admin-budget-limit">
              <strong>{sys ? fmt(sys.limit) : '…'}</strong>
              <span>daily budget</span>
            </div>
            <div className="admin-budget-sep">·</div>
            <div className="admin-budget-pct">
              <strong>{percent.toFixed(1)}%</strong>
              <span>of budget</span>
            </div>
          </div>

          <div className="admin-bar">
            <div
              className={`admin-bar-fill admin-bar-fill--${barState}`}
              style={{ width: `${Math.min(percent, 100)}%` }}
            />
          </div>

          <div className="admin-budget-foot">
            Resets at UTC midnight · {sys ? formatDate(sys.resets_at) : ''}
          </div>
        </section>

        {/* ── Totals row ── */}
        <section className="admin-stats-row">
          <StatCard label="Registered users"   value={t ? fmt(t.users)            : '…'} />
          <StatCard label="Uploads today"      value={t ? fmt(t.uploads_today)    : '…'} />
          <StatCard label="Uploads all-time"   value={t ? fmt(t.uploads_all_time) : '…'} />
          <StatCard label="Tokens all-time"    value={t ? fmt(t.tokens_all_time)  : '…'} />
          {t && t.orphan_tokens > 0 && (
            <StatCard label="Orphan tokens" value={fmt(t.orphan_tokens)} hint="From deleted accounts" />
          )}
        </section>

        {/* ── Per-user table ── */}
        <section className="admin-card">
          <div className="admin-card-head">
            <span className="admin-card-title">👥 Per-user breakdown</span>
            <span className="admin-card-sub">Sorted by tokens used today</span>
          </div>

          {stats && stats.users.length === 0 ? (
            <div className="admin-empty">No registered users yet.</div>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Email</th>
                    <th className="num">Tokens today</th>
                    <th className="num">Tokens all-time</th>
                    <th className="num">Uploads today</th>
                    <th className="num">Uploads all-time</th>
                    <th>Registered</th>
                  </tr>
                </thead>
                <tbody>
                  {stats?.users.map((u, i) => (
                    <tr key={u.id} className={u.tokens_today > 0 ? 'admin-row--active' : ''}>
                      <td className="num dim">{i + 1}</td>
                      <td className="email">{u.email}</td>
                      <td className="num"><strong>{fmt(u.tokens_today)}</strong></td>
                      <td className="num dim">{fmt(u.tokens_all_time)}</td>
                      <td className="num">{u.uploads_today}</td>
                      <td className="num dim">{u.uploads_all_time}</td>
                      <td className="dim">{formatDate(u.registered_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="admin-stat-card">
      <span className="admin-stat-value">{value}</span>
      <span className="admin-stat-label">{label}</span>
      {hint && <span className="admin-stat-hint">{hint}</span>}
    </div>
  );
}
