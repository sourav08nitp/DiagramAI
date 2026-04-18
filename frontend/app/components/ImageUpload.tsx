'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Question } from './QuestionPanel';

export interface Page {
  imageId: string;
  imageUrl: string;
  paperName: string;
  provider: string;
  questions: Question[];
}

export interface Usage {
  used:      number;
  limit:     number;
  remaining: number;
  resets_at: string;
}

interface Props {
  onUpload:    (pages: Page[], latestUsage?: Usage) => void;
  initialUsage?: Usage | null;
}

const FEATURES = [
  { icon: '🎯', label: 'Smart Detection', desc: 'Auto-detects diagram regions'   },
  { icon: '✏️', label: 'Fine-tune',       desc: 'Drag & resize with live preview' },
  { icon: '🗂️', label: 'Question Map',    desc: 'Maps diagrams to questions'     },
  { icon: '📦', label: 'Export',          desc: 'JSON + PNG crop download'       },
];

const TRUST_POINTS = [
  { icon: '🔒', label: 'Private processing',    desc: 'Files stay on your own server' },
  { icon: '⚡', label: 'Instant live crops',    desc: 'Edges update as you drag boxes' },
  { icon: '📑', label: 'Multi-page workflow',   desc: 'Upload entire papers in one go' },
];

export default function ImageUpload({ onUpload, initialUsage }: Props) {
  const [dragging, setDragging] = useState(false);
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState('');
  const [progress, setProgress] = useState<{ current: number; total: number } | null>(null);
  const [usage,    setUsage]    = useState<Usage | null>(initialUsage ?? null);

  useEffect(() => { if (initialUsage) setUsage(initialUsage); }, [initialUsage]);

  useEffect(() => {
    fetch('http://localhost:8000/api/usage', { credentials: 'include' })
      .then(r => r.ok ? r.json() : null)
      .then((u: Usage | null) => { if (u) setUsage(u); })
      .catch(() => { /* ignore */ });
  }, []);

  const uploadOne = useCallback(async (file: File): Promise<{ page: Page; usage?: Usage }> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`http://localhost:8000/api/upload?provider=openai`, {
      method:      'POST',
      credentials: 'include',
      body:        form,
    });
    if (!res.ok) {
      if (res.status === 429 || res.status === 503) {
        let detail = res.status === 503
          ? 'System AI budget reached. New uploads paused until UTC midnight.'
          : 'Daily upload limit reached (50/day). Resets at UTC midnight.';
        try { detail = (await res.json())?.detail || detail; } catch { /* ignore */ }
        const err = new Error(detail);
        (err as any).quotaExceeded = true;
        throw err;
      }
      throw new Error(`Server error ${res.status} for ${file.name}`);
    }
    const data = await res.json();
    const rawQs = Array.isArray(data.questions) ? data.questions : [];
    return {
      page: {
        imageId:   data.image_id,
        imageUrl:  data.image_url,
        paperName: data.original_name || file.name,
        provider:  'openai',
        questions: rawQs.map((q: any) => ({
          q_no:      q.q_no,
          has_image: q.has_image,
          bbox:      q.bbox ?? null,
        })),
      },
      usage: data.usage,
    };
  }, []);

  const handleFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter(f => f.type.startsWith('image/'));
    if (files.length === 0) {
      setError('Please upload image files (JPG, PNG, WebP)');
      return;
    }
    setLoading(true);
    setError('');
    setProgress({ current: 0, total: files.length });

    const pages: Page[] = [];
    const failures: string[] = [];
    let latestUsage: Usage | undefined;
    let quotaHit = false;

    for (let i = 0; i < files.length; i++) {
      setProgress({ current: i + 1, total: files.length });
      try {
        const { page, usage: u } = await uploadOne(files[i]);
        pages.push(page);
        if (u) { latestUsage = u; setUsage(u); }
      } catch (e: any) {
        failures.push(`${files[i].name}: ${e.message || 'failed'}`);
        if (e.quotaExceeded) {
          quotaHit = true;
          break;  // no point trying the rest
        }
      }
    }

    setProgress(null);
    setLoading(false);

    if (quotaHit) {
      try {
        const res = await fetch('http://localhost:8000/api/usage', { credentials: 'include' });
        if (res.ok) { const u = await res.json(); setUsage(u); latestUsage = u; }
      } catch { /* ignore */ }
    }

    if (pages.length === 0) {
      setError(quotaHit
        ? failures[0]
        : `All uploads failed.\n${failures.join('\n')}`);
      return;
    }
    if (failures.length > 0) {
      setError(`${failures.length} file(s) failed:\n${failures.join('\n')}`);
    }
    onUpload(pages, latestUsage);
  }, [onUpload, uploadOne]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length > 0) handleFiles(e.dataTransfer.files);
  }, [handleFiles]);

  return (
    <div className="upload-page">

      {/* Hero */}
      <div className="upload-hero">
        <div className="upload-logo-ring">⚡</div>
        <h1 className="upload-title">DiagramAI</h1>
        <p className="upload-subtitle">
          Detect, crop &amp; export diagrams from any question paper — in seconds.
        </p>
        {usage && (
          <div className={`usage-pill ${usage.remaining === 0 ? 'usage-pill--empty' : usage.remaining <= 5 ? 'usage-pill--low' : ''}`}>
            <span className="usage-pill-icon">📊</span>
            <span className="usage-pill-text">
              <strong>{usage.remaining}</strong> / {usage.limit} uploads left today
            </span>
            <span className="usage-pill-hint">resets at UTC midnight</span>
          </div>
        )}
      </div>

      {/* Trust row */}
      <div className="trust-row">
        {TRUST_POINTS.map(t => (
          <div key={t.label} className="trust-chip" title={t.desc}>
            <span className="trust-chip-icon">{t.icon}</span>
            <div className="trust-chip-text">
              <span className="trust-chip-label">{t.label}</span>
              <span className="trust-chip-desc">{t.desc}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Drop zone */}
      <div
        onDragOver={e => { if (usage?.remaining === 0) return; e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => { if (usage?.remaining === 0) { e.preventDefault(); return; } onDrop(e); }}
        className={[
          'upload-zone',
          dragging ? 'upload-zone--drag' : '',
          loading  ? 'upload-zone--loading' : '',
          usage?.remaining === 0 ? 'upload-zone--locked' : '',
        ].join(' ')}
        onClick={() => {
          if (loading || usage?.remaining === 0) return;
          document.getElementById('file-input')?.click();
        }}
      >
        <input
          id="file-input" type="file" accept="image/*" multiple className="hidden"
          onChange={e => {
            if (e.target.files && e.target.files.length > 0) handleFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {loading ? (
          <div className="upload-loading">
            <div className="spinner upload-spinner" />
            <p className="upload-loading-text">
              {progress
                ? `Processing ${progress.current} / ${progress.total} — detecting diagrams…`
                : 'Processing & detecting diagrams…'}
            </p>
            <p className="upload-loading-sub">This may take a few seconds per page</p>
          </div>
        ) : (
          <>
            <div className="upload-icon-wrap">
              <svg className="upload-icon" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5}
                  d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
            </div>
            <p className="upload-main-text">
              {dragging ? '✨ Drop to analyse!' : 'Drop your question paper pages here'}
            </p>
            <p className="upload-sub-text">
              or <span className="upload-browse-link">click to browse</span> · select multiple files for a multi-page paper
            </p>
            <p className="upload-formats">JPG · PNG · WebP</p>
          </>
        )}
      </div>

      {error && <div className="upload-error" style={{ whiteSpace: 'pre-line' }}>⚠️ {error}</div>}

      {/* Feature cards */}
      <div className="upload-features">
        {FEATURES.map(f => (
          <div key={f.label} className="upload-feature-card">
            <span className="upload-feature-icon">{f.icon}</span>
            <span className="upload-feature-label">{f.label}</span>
            <span className="upload-feature-desc">{f.desc}</span>
          </div>
        ))}
      </div>

    </div>
  );
}
