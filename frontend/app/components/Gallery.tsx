'use client';

import { useEffect, useState, useCallback } from 'react';

interface PaperItem {
  image_id:           string;
  original_name:      string;
  image_url:          string;
  question_count:     number;
  diagram_count:      number;
  manually_corrected: boolean;
}

interface Props {
  currentId:      string | null;
  onLoad:         (id: string, url: string, questions: any[], name: string) => void;
  refreshTrigger: number;
}

export default function Gallery({ currentId, onLoad, refreshTrigger }: Props) {
  const [items,       setItems]       = useState<PaperItem[]>([]);
  const [loading,     setLoading]     = useState(false);
  const [deleting,    setDeleting]    = useState<string | null>(null);
  const [clearingAll, setClearingAll] = useState(false);

  const fetchList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('http://localhost:8000/api/list', { credentials: 'include' });
      if (res.ok) setItems(await res.json());
    } catch { /* backend offline */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { fetchList(); }, [fetchList, refreshTrigger]);

  const handleLoad = async (item: PaperItem) => {
    console.log('[DBG Gallery.handleLoad] click', item.image_id);
    try {
      const res = await fetch(`http://localhost:8000/api/results/${item.image_id}`, { credentials: 'include' });
      console.log('[DBG Gallery.handleLoad] fetch status', res.status);
      if (!res.ok) return;
      const data = await res.json();
      console.log('[DBG Gallery.handleLoad] calling onLoad', { image_url: data.image_url, qsLen: data.questions?.length });
      onLoad(item.image_id, data.image_url, data.questions, item.original_name);
      console.log('[DBG Gallery.handleLoad] onLoad returned');
    } catch (e) {
      console.error('[DBG Gallery.handleLoad] threw', e);
    }
  };

  const handleClearAll = async () => {
    if (items.length === 0) return;
    if (!confirm(`Clear all ${items.length} papers from history? This cannot be undone.`)) return;
    setClearingAll(true);
    try {
      const res = await fetch('http://localhost:8000/api/delete-all', {
        method:      'DELETE',
        credentials: 'include',
      });
      if (!res.ok) throw new Error('Clear failed');
      setItems([]);
    } catch {
      alert('Clear all failed. Is the backend running?');
    } finally {
      setClearingAll(false);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    if (!confirm('Delete this paper and all annotations?')) return;
    setDeleting(id);
    try {
      await fetch(`http://localhost:8000/api/delete/${id}`, {
        method:      'DELETE',
        credentials: 'include',
      });
      setItems(prev => prev.filter(i => i.image_id !== id));
    } catch { alert('Delete failed'); }
    finally { setDeleting(null); }
  };

  if (items.length === 0 && !loading) return null;

  return (
    <aside className="gallery-panel">
      <div className="gallery-header">
        <span className="gallery-title">📂 History</span>
        <span className="gallery-count">{items.length}</span>
        {items.length > 0 && (
          <button
            onClick={handleClearAll}
            disabled={clearingAll}
            className="gallery-clear-all"
            title="Delete all papers from history"
          >
            {clearingAll ? '…' : '🗑 Clear all'}
          </button>
        )}
      </div>

      <div className="gallery-list">
        {loading && (
          <div className="gallery-loading">
            <div className="spinner" style={{ width: 18, height: 18 }} />
          </div>
        )}

        {items.map(item => (
          <div
            key={item.image_id}
            onClick={() => handleLoad(item)}
            className={`gallery-item ${currentId === item.image_id ? 'gallery-item--active' : ''}`}
          >
            <div className="gallery-thumb">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={item.image_url} alt={item.original_name} />
            </div>

            <div className="gallery-info">
              <p className="gallery-name" title={item.original_name}>
                {item.original_name?.length > 20
                  ? item.original_name.slice(0, 20) + '…'
                  : item.original_name}
              </p>
              <div className="gallery-meta">
                <span className="meta-chip meta-q">{item.question_count}Q</span>
                <span className="meta-chip meta-d">{item.diagram_count}🖼</span>
                {item.manually_corrected && (
                  <span className="meta-chip meta-ok">✓ Saved</span>
                )}
              </div>
            </div>

            <button
              onClick={e => handleDelete(e, item.image_id)}
              className="gallery-del"
              title="Delete"
              disabled={deleting === item.image_id}
            >
              {deleting === item.image_id ? '…' : '✕'}
            </button>
          </div>
        ))}
      </div>
    </aside>
  );
}
