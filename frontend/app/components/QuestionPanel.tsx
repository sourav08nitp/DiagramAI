'use client';

import { useState, useEffect } from 'react';

export interface Question {
  q_no:      number;
  has_image: boolean;
  bbox:      [number, number, number, number] | null;
}

interface Props {
  questions: Question[];
  selectedQ: number | null;
  onSelect:  (q_no: number) => void;
  onChange:  (q_no: number, updates: Partial<Question>) => void;
  onDelete:  (q_no: number) => void;
  onAdd:     () => void;
}

/** Editable [x, y, w, h] coordinate row — syncs with canvas via onChange */
function BBoxEditor({
  q_no, bbox, onChange,
}: {
  q_no: number;
  bbox: [number, number, number, number];
  onChange: (q_no: number, updates: Partial<Question>) => void;
}) {
  // Local draft strings so user can type freely before committing
  const [draft, setDraft] = useState(bbox.map(String));

  // Keep local draft in sync when bbox changes externally (drag / resize)
  useEffect(() => {
    setDraft(bbox.map(String));
  }, [bbox[0], bbox[1], bbox[2], bbox[3]]);   // eslint-disable-line react-hooks/exhaustive-deps

  const labels = ['x', 'y', 'w', 'h'];

  const commit = (idx: number, raw: string) => {
    const val = parseInt(raw, 10);
    if (isNaN(val) || val < 0) return;          // ignore invalid input
    const next = [...bbox] as [number,number,number,number];
    next[idx] = val;
    onChange(q_no, { bbox: next, has_image: true });
  };

  return (
    <div className="bbox-editor" onClick={e => e.stopPropagation()}>
      {labels.map((lbl, i) => (
        <div key={lbl} className="bbox-field">
          <label className="bbox-label">{lbl}</label>
          <input
            id={`bbox-q${q_no}-${lbl}`}
            className="bbox-input"
            type="number"
            min={0}
            value={draft[i]}
            onChange={e => {
              const next = [...draft];
              next[i] = e.target.value;
              setDraft(next);
            }}
            onBlur={e => commit(i, e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') commit(i, (e.target as HTMLInputElement).value);
            }}
          />
        </div>
      ))}
    </div>
  );
}

export default function QuestionPanel({ questions, selectedQ, onSelect, onChange, onDelete, onAdd }: Props) {
  const withDiagram    = questions.filter(q => q.has_image).length;
  const withoutDiagram = questions.length - withDiagram;

  return (
    <div className="qp-wrapper">

      {/* Header */}
      <div className="qp-header">
        <div>
          <p className="qp-title">Questions</p>
          <div className="qp-stats">
            <span className="stat-badge stat-all">{questions.length} total</span>
            <span className="stat-badge stat-has">✓ {withDiagram}</span>
            <span className="stat-badge stat-no">✕ {withoutDiagram}</span>
          </div>
        </div>
        <button className="btn-add-q" onClick={onAdd} title="Add blank question">＋</button>
      </div>

      {/* List */}
      <div className="qp-list">
        {questions.length === 0 && (
          <p className="qp-empty">No questions detected yet.<br />Upload a paper or add manually.</p>
        )}

        {questions.map(q => (
          <div
            key={q.q_no}
            onClick={() => onSelect(q.q_no)}
            className={`qp-item ${selectedQ === q.q_no ? 'qp-item--active' : ''}`}
          >
            {/* Row 1 */}
            <div className="qp-row1">
              <span className={`qp-qno ${selectedQ === q.q_no ? 'qp-qno--active' : ''}`}>
                Q{q.q_no}
              </span>
              <div className="qp-row-right">
                <span className={`badge ${q.has_image ? 'badge-has' : 'badge-no'}`}>
                  {q.has_image ? '✓ Image' : '✕ No img'}
                </span>
                <button
                  className="qp-del"
                  onClick={e => { e.stopPropagation(); onDelete(q.q_no); }}
                  title={`Remove Q${q.q_no}`}
                >✕</button>
              </div>
            </div>

            {/* Editable BBox or placeholder */}
            {q.has_image && q.bbox ? (
              <BBoxEditor q_no={q.q_no} bbox={q.bbox} onChange={onChange} />
            ) : (
              <p className="qp-coords" style={{ color: 'var(--text-dim)' }}>no bbox</p>
            )}

            {/* Toggle image flag */}
            <button
              className="qp-toggle"
              onClick={e => { e.stopPropagation(); onChange(q.q_no, { has_image: !q.has_image }); }}
            >
              {q.has_image ? '🚫 Mark no image' : '🖼 Mark has image'}
            </button>
          </div>
        ))}
      </div>

      {/* Legend */}
      <div className="qp-legend">
        <span>🖱 Click → highlight on canvas</span>
        <span>↔ Drag &amp; resize boxes</span>
        <span>✏️ Draw on blank area → new box</span>
        <span>⌦ Del key → remove selected</span>
      </div>

    </div>
  );
}
