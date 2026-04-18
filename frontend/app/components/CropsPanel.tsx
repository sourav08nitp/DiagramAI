'use client';

import { useState } from 'react';
import type { Question } from './QuestionPanel';

interface PageLike {
  imageId:   string;
  questions: Question[];
}

interface Props {
  pages: PageLike[];
}

function totalDiagrams(pages: PageLike[]): number {
  let n = 0;
  for (const p of pages) {
    for (const q of p.questions) {
      if (q.has_image && q.bbox) n++;
    }
  }
  return n;
}

function pagesWithDiagrams(pages: PageLike[]): number {
  return pages.filter(p => p.questions.some(q => q.has_image && q.bbox)).length;
}

export default function CropsPanel({ pages }: Props) {
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState('');

  const diagramCount = totalDiagrams(pages);
  const pageCount    = pages.length;
  const ready        = pagesWithDiagrams(pages);
  const hasDiagrams  = diagramCount > 0;
  const isMulti      = pageCount > 1;

  const handleDownloadZip = async () => {
    setLoading(true);
    setError('');
    try {
      const payload = {
        pages: pages.map(p => ({ image_id: p.imageId, questions: p.questions })),
      };
      const res = await fetch('http://localhost:8000/api/crop/batch/download', {
        method:      'POST',
        credentials: 'include',
        headers:     { 'Content-Type': 'application/json' },
        body:        JSON.stringify(payload),
      });
      if (!res.ok) {
        let detail = 'Download failed';
        try { detail = (await res.json())?.detail || detail; } catch { /* ignore */ }
        throw new Error(detail);
      }

      // Stream the response as a Blob and trigger a download
      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') || '';
      const match = disposition.match(/filename="?([^"]+)"?/i);
      const suggested = match?.[1] || `diagrams_${pageCount}pages.zip`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = suggested;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e: any) {
      setError(e.message || 'Download failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="crops-panel">
      <div className="crops-header">
        <span className="crops-title">📦 Export diagrams</span>
      </div>

      <div className="crops-body">
        <p className="crops-desc">
          {isMulti
            ? `Downloads every diagram from all ${pageCount} pages in one ZIP, organized into per-page folders.`
            : 'Live crops update as you drag or resize a box. Click below to download every diagram as a ZIP.'}
        </p>

        {!hasDiagrams && (
          <p className="crops-warn">⚠️ No diagram bboxes yet.</p>
        )}

        {hasDiagrams && (
          <p className="crops-stats">
            <strong>{diagramCount}</strong> diagram{diagramCount === 1 ? '' : 's'}
            {isMulti && <> across <strong>{ready}</strong> / {pageCount} pages</>}
          </p>
        )}

        <button
          onClick={handleDownloadZip}
          disabled={loading || !hasDiagrams}
          className="btn-primary"
        >
          {loading ? (
            <><span className="spinner" style={{ width: 14, height: 14 }} /> Preparing ZIP…</>
          ) : isMulti ? `⬇ Download all ${pageCount} pages as ZIP` : '⬇ Download all as ZIP'}
        </button>

        {error && <p className="crops-error">⚠️ {error}</p>}
      </div>
    </div>
  );
}
