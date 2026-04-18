'use client';

import { useCallback, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import ImageUpload, { type Page } from './components/ImageUpload';
import QuestionPanel, { type Question } from './components/QuestionPanel';
import Gallery from './components/Gallery';
import CropsPanel from './components/CropsPanel';
import LoginScreen from './components/LoginScreen';

const AnnotationCanvas  = dynamic(() => import('./components/AnnotationCanvas'),  { ssr: false });
const LiveCropsPreview  = dynamic(() => import('./components/LiveCropsPreview'),  { ssr: false });

let nextQNo = 100;

export default function Home() {
  console.log('[DBG Home] render');
  const [authUser,       setAuthUser]       = useState<{ email: string } | null | undefined>(undefined);
  const [sysUsage,       setSysUsage]       = useState<{ used: number; limit: number; remaining: number; percent: number; locked: boolean; resets_at: string } | null>(null);
  const [pages,          setPages]          = useState<Page[]>([]);
  const [pageIdx,        setPageIdx]        = useState(0);
  const [selectedQ,      setSelectedQ]      = useState<number | null>(null);
  const [saving,         setSaving]         = useState(false);
  const [saved,          setSaved]          = useState(false);
  const [refreshTrigger, setRefreshTrigger] = useState(0);

  const currentPage    = pages[pageIdx];
  const imageId        = currentPage?.imageId ?? null;
  const imageUrl       = currentPage?.imageUrl ?? '';
  const paperName      = currentPage?.paperName ?? '';
  const questions      = currentPage?.questions ?? [];

  useEffect(() => {
    let cancelled = false;
    fetch('http://localhost:8000/api/auth/me', { credentials: 'include' })
      .then(r => r.ok ? r.json() : { authenticated: false })
      .then(data => {
        if (cancelled) return;
        if (data.authenticated) {
          setAuthUser({ email: data.email || '' });
          if (data.system_usage) setSysUsage(data.system_usage);
        } else {
          setAuthUser(null);
        }
      })
      .catch(() => { if (!cancelled) setAuthUser(null); });
    return () => { cancelled = true; };
  }, []);

  const refreshSystemUsage = useCallback(async () => {
    try {
      const res = await fetch('http://localhost:8000/api/system-usage', { credentials: 'include' });
      if (res.ok) setSysUsage(await res.json());
    } catch { /* ignore */ }
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await fetch('http://localhost:8000/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } catch { /* ignore */ }
    setPages([]);
    setPageIdx(0);
    setSelectedQ(null);
    setSaved(false);
    setAuthUser(null);
  }, []);

  const updateCurrent = useCallback((updater: (q: Question[]) => Question[]) => {
    setPages(prev => prev.map((p, i) => i === pageIdx ? { ...p, questions: updater(p.questions) } : p));
    setSaved(false);
  }, [pageIdx]);

  // ── Upload flow (multi-page) ────────────────────────────────────────────────
  const handleMultiUpload = useCallback((newPages: Page[]) => {
    console.log('[DBG handleMultiUpload] called with', newPages.length, 'pages');
    setPages(newPages);
    setPageIdx(0);
    setSelectedQ(null);
    setSaved(false);
    setRefreshTrigger(t => t + 1);
    refreshSystemUsage();
  }, [refreshSystemUsage]);

  // ── Gallery load (single paper as 1-page session) ──────────────────────────
  const handleGalleryLoad = useCallback((id: string, url: string, qs: any[], name: string = '', provider: string = 'openai') => {
    console.log('[DBG handleGalleryLoad] called with', { id, url, qsLen: Array.isArray(qs) ? qs.length : typeof qs, name, provider });
    const safeQs = Array.isArray(qs) ? qs : [];
    const page: Page = {
      imageId:   id,
      imageUrl:  url,
      paperName: name,
      provider,
      questions: safeQs.map(q => ({ q_no: q.q_no, has_image: q.has_image, bbox: q.bbox ?? null })),
    };
    setPages([page]);
    setPageIdx(0);
    setSelectedQ(null);
    setSaved(false);
    setRefreshTrigger(t => t + 1);
  }, []);

  // ── Edit handlers (operate on current page) ─────────────────────────────────
  const handleQuestionChange = useCallback((q_no: number, updates: Partial<Question>) => {
    updateCurrent(qs => qs.map(q => q.q_no === q_no ? { ...q, ...updates } : q));
  }, [updateCurrent]);

  const handleAddQuestion = useCallback(() => {
    const q_no = nextQNo++;
    updateCurrent(qs => [...qs, { q_no, has_image: false, bbox: null }]);
    setSelectedQ(q_no);
  }, [updateCurrent]);

  const handleDeleteQuestion = useCallback((q_no: number) => {
    updateCurrent(qs => qs.filter(q => q.q_no !== q_no));
    setSelectedQ(prev => (prev === q_no ? null : prev));
  }, [updateCurrent]);

  const handleBoxChange = useCallback((q_no: number, bbox: [number,number,number,number]) => {
    updateCurrent(qs => qs.map(q => q.q_no === q_no ? { ...q, bbox, has_image: true } : q));
  }, [updateCurrent]);

  const handleBoxDelete = useCallback((q_no: number) => {
    updateCurrent(qs => qs.map(q => q.q_no === q_no ? { ...q, bbox: null, has_image: false } : q));
    setSelectedQ(null);
  }, [updateCurrent]);

  const handleBoxAdd = useCallback((bbox: [number,number,number,number]) => {
    const q_no = nextQNo++;
    updateCurrent(qs => [...qs, { q_no, has_image: true, bbox }]);
    setSelectedQ(q_no);
  }, [updateCurrent]);

  // ── Save current page ───────────────────────────────────────────────────────
  const saveToBackend = async (page: Page) => {
    const res = await fetch('http://localhost:8000/api/save', {
      method:      'POST',
      credentials: 'include',
      headers:     { 'Content-Type': 'application/json' },
      body:        JSON.stringify({ image_id: page.imageId, questions: page.questions }),
    });
    if (res.status === 401) { setAuthUser(null); throw new Error('Session expired'); }
    if (!res.ok) throw new Error('Save failed');
  };

  const handleSave = async () => {
    if (!currentPage) return;
    setSaving(true);
    try {
      await saveToBackend(currentPage);
      setSaved(true);
      setRefreshTrigger(t => t + 1);
    } catch {
      alert('Save failed. Is the backend running?');
    } finally {
      setSaving(false);
    }
  };

  // ── Page navigation (auto-save current before moving) ──────────────────────
  const goToPage = async (newIdx: number) => {
    if (newIdx < 0 || newIdx >= pages.length || newIdx === pageIdx) return;
    if (currentPage && !saved) {
      try { await saveToBackend(currentPage); } catch { /* silent */ }
    }
    setPageIdx(newIdx);
    setSelectedQ(null);
    setSaved(false);
  };

  const handleReset = () => {
    setPages([]);
    setPageIdx(0);
    setSelectedQ(null);
    setSaved(false);
  };

  const hasSession = pages.length > 0;
  const hasImages  = questions.filter(q => q.has_image && q.bbox).length;
  const isMultiPage = pages.length > 1;

  if (authUser === undefined) {
    return (
      <div className="app-root app-loading">
        <div className="bg-orb bg-orb-1" />
        <div className="bg-orb bg-orb-2" />
        <div className="bg-orb bg-orb-3" />
        <div className="spinner" style={{ width: 32, height: 32 }} />
      </div>
    );
  }
  if (authUser === null) {
    return <LoginScreen onAuthed={(email) => setAuthUser({ email })} />;
  }

  return (
    <div className="app-root">

      {/* Background gradient orbs */}
      <div className="bg-orb bg-orb-1" />
      <div className="bg-orb bg-orb-2" />
      <div className="bg-orb bg-orb-3" />

      {/* ── Header ── */}
      <header className="app-header">
        <button
          type="button"
          className="header-brand header-brand--link"
          onClick={handleReset}
          title="Back to home"
          suppressHydrationWarning
        >
          <div className="header-logo">D</div>
          <span className="header-name">DiagramAI</span>
          <span className="header-badge">Beta</span>
        </button>

        {hasSession ? (
          <div className="header-actions">
            {paperName && (
              <span className="header-file-name" title={paperName}>📄 {paperName}</span>
            )}

            {isMultiPage && (
              <div className="page-nav">
                <button
                  className="page-nav-btn"
                  onClick={() => goToPage(pageIdx - 1)}
                  disabled={pageIdx === 0 || saving}
                  title="Previous page"
                >‹ Prev</button>
                <span className="page-nav-label">
                  Page <strong>{pageIdx + 1}</strong> / {pages.length}
                </span>
                <button
                  className="page-nav-btn page-nav-btn--next"
                  onClick={() => goToPage(pageIdx + 1)}
                  disabled={pageIdx === pages.length - 1 || saving}
                  title="Next page"
                >Next ›</button>
              </div>
            )}

            <div className="header-stats">
              <span className="stat-q">{questions.length}</span> Qs
              <span className="stat-sep">·</span>
              <span className="stat-d">{hasImages}</span> diagrams
            </div>
            <button onClick={handleSave} disabled={saving} className="btn-primary">
              {saving
                ? <><span className="spinner" style={{ width: 14, height: 14 }} /> Saving…</>
                : saved ? '✅ Saved!' : '💾 Save'
              }
            </button>
            <button onClick={handleReset} className="btn-ghost">↩ Reset</button>
            <span className="header-user" title={authUser.email}>👤 {authUser.email}</span>
            <button onClick={handleLogout} className="btn-ghost" title="Sign out">🔒 Sign out</button>
          </div>
        ) : (
          <div className="header-actions">
            <div className="header-stats" style={{ fontSize: 12, color: 'var(--text-dim)' }}>
              Upload a question paper to get started
            </div>
            <span className="header-user" title={authUser.email}>👤 {authUser.email}</span>
            <button onClick={handleLogout} className="btn-ghost" title="Sign out">🔒 Sign out</button>
          </div>
        )}
      </header>

      {sysUsage?.locked && (
        <div className="sys-locked-banner">
          🚫 <strong>Daily AI budget reached.</strong> New uploads are paused until UTC midnight. You can still edit, save, and download your existing papers.
        </div>
      )}

      {/* ── Body ── */}
      <main style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative', zIndex: 1 }}>
        {!hasSession ? (
          /* ─ Upload screen ─ */
          <div className="gallery-outer">
            <div className="gallery-upload-wrap">
              <ImageUpload onUpload={handleMultiUpload} />
            </div>
            <Gallery currentId={null} onLoad={handleGalleryLoad} refreshTrigger={refreshTrigger} />
          </div>
        ) : (
          /* ─ Annotation screen ─ */
          <div className="annotation-layout">
            <div className="canvas-area">
              <AnnotationCanvas
                key={imageUrl}
                imageUrl={imageUrl}
                questions={questions}
                selectedQ={selectedQ}
                onSelectQ={setSelectedQ}
                onBoxChange={handleBoxChange}
                onBoxDelete={handleBoxDelete}
                onBoxAdd={handleBoxAdd}
              />
              <LiveCropsPreview
                imageUrl={imageUrl}
                questions={questions}
                selectedQ={selectedQ}
                onSelectQ={setSelectedQ}
                onBoxChange={handleBoxChange}
              />
            </div>

            <aside className="sidebar">
              <div className="qp-wrapper">
                <QuestionPanel
                  questions={questions}
                  selectedQ={selectedQ}
                  onSelect={setSelectedQ}
                  onChange={handleQuestionChange}
                  onDelete={handleDeleteQuestion}
                  onAdd={handleAddQuestion}
                />
              </div>
              {imageId && (
                <CropsPanel
                  pages={pages.map(p => ({ imageId: p.imageId, questions: p.questions }))}
                />
              )}
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
