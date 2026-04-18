'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Stage, Layer, Image as KonvaImage, Rect, Transformer, Text } from 'react-konva';
import useImage from 'use-image';
import type { Question } from './QuestionPanel';

interface Props {
  imageUrl:    string;
  questions:   Question[];
  selectedQ:   number | null;
  onSelectQ:   (q_no: number) => void;
  onBoxChange: (q_no: number, bbox: [number,number,number,number]) => void;
}

const THUMB_MAX    = 190;
const LIGHTBOX_PAD = 120;
const VIEW_PAD     = 0.6;   // 60% padding around bbox in lightbox view window
const MAX_ZOOM     = 6;

export default function LiveCropsPreview({
  imageUrl, questions, selectedQ, onSelectQ, onBoxChange,
}: Props) {
  const [imgW, setImgW] = useState(0);
  const [imgH, setImgH] = useState(0);
  const [previewQ, setPreviewQ] = useState<number | null>(null);
  const [vpW, setVpW] = useState(0);
  const [vpH, setVpH] = useState(0);

  useEffect(() => {
    setImgW(0);
    setImgH(0);
    if (!imageUrl) return;
    const img = new window.Image();
    img.src = imageUrl;
    img.onload = () => {
      setImgW(img.naturalWidth);
      setImgH(img.naturalHeight);
    };
  }, [imageUrl]);

  useEffect(() => {
    const update = () => {
      setVpW(window.innerWidth);
      setVpH(window.innerHeight);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    if (previewQ === null) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewQ(null);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [previewQ]);

  useEffect(() => { setPreviewQ(null); }, [imageUrl]);

  const crops       = questions.filter(q => q.has_image && q.bbox);
  const previewCrop = previewQ !== null ? crops.find(q => q.q_no === previewQ) : null;

  const openPreview = (e: React.MouseEvent, q_no: number) => {
    e.preventDefault();
    e.stopPropagation();
    onSelectQ(q_no);
    setPreviewQ(q_no);
  };

  return (
    <aside className="live-crops">
      <div className="live-crops-header">
        <span className="live-crops-title">✂️ Live crops</span>
        <span className="live-crops-count">{crops.length}</span>
      </div>

      <div className="live-crops-grid">
        {crops.length === 0 ? (
          <p className="live-crops-empty">
            Draw or auto-detect a diagram on the paper — its live crop appears here instantly.
            Double-click or right-click a crop to preview & fine-tune edges.
          </p>
        ) : (
          crops.map(q => {
            const [ox, oy, ow, oh] = q.bbox!;
            if (ow <= 0 || oh <= 0 || imgW === 0 || imgH === 0) return null;
            const scale = Math.min(THUMB_MAX / ow, THUMB_MAX / oh, 1);
            const tw = Math.max(1, Math.round(ow * scale));
            const th = Math.max(1, Math.round(oh * scale));
            const bgW = Math.round(imgW * scale);
            const bgH = Math.round(imgH * scale);
            const bgX = -Math.round(ox * scale);
            const bgY = -Math.round(oy * scale);
            const isSel = selectedQ === q.q_no;
            return (
              <div
                key={q.q_no}
                className={`live-crop-item ${isSel ? 'live-crop-item--sel' : ''}`}
                onClick={() => onSelectQ(q.q_no)}
                onDoubleClick={e => openPreview(e, q.q_no)}
                onContextMenu={e => openPreview(e, q.q_no)}
                title={`Q${q.q_no} — double-click or right-click to enlarge & edit`}
              >
                <div className="live-crop-thumb-wrap">
                  <div
                    className="live-crop-thumb"
                    style={{
                      width:  tw,
                      height: th,
                      backgroundImage:    `url(${imageUrl})`,
                      backgroundRepeat:   'no-repeat',
                      backgroundSize:     `${bgW}px ${bgH}px`,
                      backgroundPosition: `${bgX}px ${bgY}px`,
                    }}
                  />
                </div>
                <div className="live-crop-meta">
                  <span className="live-crop-label">Q{q.q_no}</span>
                  <span className="live-crop-dims">{ow}×{oh}</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {previewCrop && imgW > 0 && imgH > 0 && vpW > 0 && (
        <LightboxEditor
          imageUrl={imageUrl}
          imgW={imgW}
          imgH={imgH}
          vpW={vpW}
          vpH={vpH}
          crop={previewCrop}
          onBoxChange={onBoxChange}
          onClose={() => setPreviewQ(null)}
        />
      )}
    </aside>
  );
}

// ────────────────────────────────────────────────────────────────────────────
// Lightbox editor — zoomed view of one bbox with draggable / resizable handles
// ────────────────────────────────────────────────────────────────────────────

interface EditorProps {
  imageUrl:    string;
  imgW:        number;
  imgH:        number;
  vpW:         number;
  vpH:         number;
  crop:        Question;
  onBoxChange: (q_no: number, bbox: [number,number,number,number]) => void;
  onClose:     () => void;
}

function LightboxEditor({ imageUrl, imgW, imgH, vpW, vpH, crop, onBoxChange, onClose }: EditorProps) {
  const [bgImage] = useImage(imageUrl);
  const rectRef        = useRef<any>(null);
  const transformerRef = useRef<any>(null);

  // Fix the view window at the initial bbox so panning doesn't jump while editing
  const initialBbox = useMemo(() => crop.bbox!, []); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(() => {
    const [ox, oy, ow, oh] = initialBbox;
    const vwX1 = Math.max(0,    Math.floor(ox - ow * VIEW_PAD));
    const vwY1 = Math.max(0,    Math.floor(oy - oh * VIEW_PAD));
    const vwX2 = Math.min(imgW, Math.ceil (ox + ow + ow * VIEW_PAD));
    const vwY2 = Math.min(imgH, Math.ceil (oy + oh + oh * VIEW_PAD));
    const vwW  = Math.max(1, vwX2 - vwX1);
    const vwH  = Math.max(1, vwY2 - vwY1);
    const maxW = Math.max(240, vpW - LIGHTBOX_PAD);
    const maxH = Math.max(240, vpH - LIGHTBOX_PAD - 120);
    const scale = Math.min(maxW / vwW, maxH / vwH, MAX_ZOOM);
    return {
      vwX1, vwY1, vwW, vwH,
      scale,
      stageW: Math.round(vwW * scale),
      stageH: Math.round(vwH * scale),
    };
  }, [initialBbox, imgW, imgH, vpW, vpH]);

  // Live bbox in original-image coordinates; kept local so transformer stays smooth
  const [bbox, setBbox] = useState<[number,number,number,number]>(initialBbox);

  // Attach transformer to the rect
  useEffect(() => {
    if (!transformerRef.current || !rectRef.current) return;
    transformerRef.current.nodes([rectRef.current]);
    transformerRef.current.getLayer()?.batchDraw();
  }, [bgImage]);

  const toStage = (v: number) => v * view.scale;
  const [ox, oy, ow, oh] = bbox;
  const rectX = toStage(ox - view.vwX1);
  const rectY = toStage(oy - view.vwY1);
  const rectW = toStage(ow);
  const rectH = toStage(oh);

  const commit = (nx: number, ny: number, nw: number, nh: number) => {
    // Clamp to image bounds
    const cx = Math.max(0,    Math.round(nx));
    const cy = Math.max(0,    Math.round(ny));
    const cw = Math.max(1,    Math.round(Math.min(nw, imgW - cx)));
    const ch = Math.max(1,    Math.round(Math.min(nh, imgH - cy)));
    const next: [number,number,number,number] = [cx, cy, cw, ch];
    setBbox(next);
    onBoxChange(crop.q_no, next);
  };

  return (
    <div className="lb-overlay" onClick={onClose}>
      <div className="lb-card lb-card--editor" onClick={e => e.stopPropagation()}>
        <div className="lb-top">
          <span className="lb-title">
            Q{crop.q_no} <span className="lb-dims">· {ow} × {oh}px  ·  {Math.round(view.scale * 100)}%</span>
          </span>
          <button className="lb-close" onClick={onClose} title="Close (Esc)">✕ Close</button>
        </div>

        <div className="lb-body">
          <Stage width={view.stageW} height={view.stageH}>
            <Layer>
              {bgImage && (
                <KonvaImage
                  image={bgImage}
                  x={-view.vwX1 * view.scale}
                  y={-view.vwY1 * view.scale}
                  width={imgW * view.scale}
                  height={imgH * view.scale}
                  listening={false}
                />
              )}

              {/* Dim everything outside the bbox */}
              <Rect x={0} y={0} width={view.stageW} height={rectY}
                    fill="rgba(2,6,14,0.55)" listening={false} />
              <Rect x={0} y={rectY + rectH} width={view.stageW} height={view.stageH - (rectY + rectH)}
                    fill="rgba(2,6,14,0.55)" listening={false} />
              <Rect x={0} y={rectY} width={rectX} height={rectH}
                    fill="rgba(2,6,14,0.55)" listening={false} />
              <Rect x={rectX + rectW} y={rectY} width={view.stageW - (rectX + rectW)} height={rectH}
                    fill="rgba(2,6,14,0.55)" listening={false} />

              {/* Editable bbox */}
              <Rect
                ref={rectRef}
                x={rectX}
                y={rectY}
                width={rectW}
                height={rectH}
                stroke="#06b6d4"
                strokeWidth={2}
                dash={[6, 3]}
                draggable
                onDragEnd={e => {
                  const node = e.target;
                  const newX = view.vwX1 + node.x() / view.scale;
                  const newY = view.vwY1 + node.y() / view.scale;
                  commit(newX, newY, ow, oh);
                }}
                onTransformEnd={e => {
                  const node = e.target;
                  const sx = node.scaleX(), sy = node.scaleY();
                  node.scaleX(1); node.scaleY(1);
                  const newX = view.vwX1 + node.x() / view.scale;
                  const newY = view.vwY1 + node.y() / view.scale;
                  const newW = (node.width()  * sx) / view.scale;
                  const newH = (node.height() * sy) / view.scale;
                  commit(newX, newY, newW, newH);
                }}
              />

              <Transformer
                ref={transformerRef}
                borderStroke="#06b6d4"
                anchorFill="#06b6d4"
                anchorStroke="#0f172a"
                anchorSize={11}
                anchorCornerRadius={3}
                rotateEnabled={false}
                borderDash={[4, 2]}
                boundBoxFunc={(_oldBox, newBox) => {
                  if (newBox.width < 6 || newBox.height < 6) return _oldBox;
                  return newBox;
                }}
              />

              {/* Corner label */}
              <Rect x={rectX} y={Math.max(0, rectY - 20)} width={72} height={18}
                    fill="#06b6d4" cornerRadius={[4,4,0,0]} listening={false} />
              <Text x={rectX + 6} y={Math.max(2, rectY - 17)}
                    text={`Q${crop.q_no}  ${ow}×${oh}`}
                    fontSize={11} fontStyle="bold" fill="white" listening={false} />
            </Layer>
          </Stage>
        </div>

        <div className="lb-hint">
          Drag the box to move · pull corners / edges to resize · changes sync to main canvas live · Esc to close
        </div>
      </div>
    </div>
  );
}
