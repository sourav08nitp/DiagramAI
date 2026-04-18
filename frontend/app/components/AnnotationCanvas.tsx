'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { Stage, Layer, Image as KonvaImage, Rect, Transformer, Text, Group, Line } from 'react-konva';
import useImage from 'use-image';
import type { Question } from './QuestionPanel';

interface Props {
  imageUrl: string;
  questions: Question[];
  selectedQ: number | null;
  onSelectQ: (q_no: number) => void;
  onBoxChange: (q_no: number, bbox: [number,number,number,number]) => void;
  onBoxDelete: (q_no: number) => void;
  onBoxAdd: (bbox: [number,number,number,number]) => void;
}

const BOX_FILL   = 'rgba(124,58,237,0.18)';
const BOX_STROKE = '#7c3aed';
const SEL_FILL   = 'rgba(6,182,212,0.20)';
const SEL_STROKE = '#06b6d4';

const MAX_W     = 920;
const GRID_STEP = 100; // grid every 100 px in original-image coords

export default function AnnotationCanvas({
  imageUrl, questions, selectedQ, onSelectQ, onBoxChange, onBoxDelete, onBoxAdd
}: Props) {
  const [bgImage]           = useImage(imageUrl);
  const [scale, setScale]   = useState(1);
  const [stageW, setStageW] = useState(MAX_W);
  const [stageH, setStageH] = useState(600);
  const [drawing, setDrawing]   = useState(false);
  const [newBox, setNewBox]     = useState<{x:number;y:number;w:number;h:number}|null>(null);
  const [tooltip, setTooltip]   = useState<{x:number;y:number;text:string}|null>(null);
  const [zoom, setZoom]         = useState(1);
  const [showGrid, setShowGrid] = useState(false);

  const [imgW, setImgW] = useState(0);
  const [imgH, setImgH] = useState(0);

  const drawStart      = useRef<{x:number;y:number}|null>(null);
  const stageRef       = useRef<any>(null);
  const transformerRef = useRef<any>(null);

  // Scale image to fit container
  useEffect(() => {
    if (!bgImage) return;
    const nw = (bgImage as any).naturalWidth  || bgImage.width;
    const nh = (bgImage as any).naturalHeight || bgImage.height;
    setImgW(nw);
    setImgH(nh);
    const s = Math.min(MAX_W / nw, 900 / nh, 1);
    setScale(s);
    setStageW(nw * s * zoom);
    setStageH(nh * s * zoom);
  }, [bgImage, zoom]);

  // Attach transformer to selected box
  useEffect(() => {
    if (!transformerRef.current || !stageRef.current) return;
    if (selectedQ !== null) {
      const node = stageRef.current.findOne(`#box-q${selectedQ}`);
      if (node) {
        transformerRef.current.nodes([node]);
        transformerRef.current.getLayer()?.batchDraw();
        return;
      }
    }
    transformerRef.current.nodes([]);
    transformerRef.current.getLayer()?.batchDraw();
  }, [selectedQ, questions]);

  // Keyboard delete
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedQ !== null) {
        if ((e.target as HTMLElement).tagName === 'INPUT') return;
        onBoxDelete(selectedQ);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedQ, onBoxDelete]);

  const toOrig = useCallback((v: number) => Math.round(v / scale / zoom), [scale, zoom]);
  const toDisp = useCallback((v: number) => v * scale * zoom,              [scale, zoom]);

  // ── Draw new box ─────────────────────────────────────────────────────────
  const handleMouseDown = (e: any) => {
    if (e.target !== e.target.getStage() && e.target.id() !== 'bg-image') return;
    const pos = stageRef.current.getPointerPosition();
    drawStart.current = pos;
    setDrawing(true);
    setNewBox({ x: pos.x, y: pos.y, w: 0, h: 0 });
  };

  const handleMouseMove = () => {
    if (!drawing || !drawStart.current || !stageRef.current) return;
    const pos = stageRef.current.getPointerPosition();
    const nb = {
      x: Math.min(drawStart.current.x, pos.x),
      y: Math.min(drawStart.current.y, pos.y),
      w: Math.abs(pos.x - drawStart.current.x),
      h: Math.abs(pos.y - drawStart.current.y),
    };
    setNewBox(nb);
    setTooltip({ x: pos.x + 8, y: pos.y + 8, text: `${toOrig(nb.w)} × ${toOrig(nb.h)}` });
  };

  const handleMouseUp = () => {
    if (!drawing || !newBox) return;
    setDrawing(false);
    setTooltip(null);
    if (newBox.w > 10 && newBox.h > 10) {
      onBoxAdd([toOrig(newBox.x), toOrig(newBox.y), toOrig(newBox.w), toOrig(newBox.h)]);
    }
    setNewBox(null);
    drawStart.current = null;
  };

  // ── Build grid ────────────────────────────────────────────────────────────
  const gridElements: React.ReactNode[] = [];
  if (showGrid && imgW > 0 && imgH > 0) {
    // Vertical lines + x labels
    for (let ox = 0; ox <= imgW; ox += GRID_STEP) {
      const xd = toDisp(ox);
      const major = ox % 500 === 0;
      gridElements.push(
        <Line key={`vl-${ox}`}
          points={[xd, 0, xd, stageH]}
          stroke={major ? 'rgba(6,182,212,0.45)' : 'rgba(6,182,212,0.14)'}
          strokeWidth={major ? 1 : 0.5}
          dash={major ? undefined : [4, 4]}
          listening={false}
        />
      );
      if (ox > 0) gridElements.push(
        <Text key={`vt-${ox}`}
          x={xd + 2} y={2}
          text={String(ox)}
          fontSize={major ? 10 : 8}
          fill={major ? '#67e8f9' : 'rgba(103,232,249,0.5)'}
          fontFamily="monospace"
          listening={false}
        />
      );
    }
    // Horizontal lines + y labels
    for (let oy = 0; oy <= imgH; oy += GRID_STEP) {
      const yd = toDisp(oy);
      const major = oy % 500 === 0;
      gridElements.push(
        <Line key={`hl-${oy}`}
          points={[0, yd, stageW, yd]}
          stroke={major ? 'rgba(6,182,212,0.45)' : 'rgba(6,182,212,0.14)'}
          strokeWidth={major ? 1 : 0.5}
          dash={major ? undefined : [4, 4]}
          listening={false}
        />
      );
      if (oy > 0) gridElements.push(
        <Text key={`ht-${oy}`}
          x={2} y={yd + 2}
          text={String(oy)}
          fontSize={major ? 10 : 8}
          fill={major ? '#67e8f9' : 'rgba(103,232,249,0.5)'}
          fontFamily="monospace"
          listening={false}
        />
      );
    }
    // 0,0 origin badge
    gridElements.push(
      <Rect key="origin-bg"
        x={0} y={0} width={28} height={16}
        fill="rgba(124,58,237,0.85)"
        cornerRadius={[0, 0, 4, 0]}
        listening={false}
      />,
      <Text key="origin-lbl"
        x={2} y={3}
        text="0,0"
        fontSize={10} fontStyle="bold" fill="white" fontFamily="monospace"
        listening={false}
      />
    );
  }

  return (
    <div className="canvas-wrapper">
      {/* Toolbar */}
      <div className="canvas-toolbar">
        <button className="zoom-btn" onClick={() => setZoom(z => Math.max(0.3, +(z - 0.1).toFixed(1)))} title="Zoom out">−</button>
        <span className="zoom-label">{Math.round(zoom * 100)}%</span>
        <button className="zoom-btn" onClick={() => setZoom(z => Math.min(3, +(z + 0.1).toFixed(1)))} title="Zoom in">+</button>
        <button className="zoom-btn zoom-reset" onClick={() => setZoom(1)} title="Reset zoom">⟳</button>

        <button
          className={`zoom-btn grid-toggle-btn${showGrid ? ' grid-toggle-btn--on' : ''}`}
          onClick={() => setShowGrid(g => !g)}
          title="Toggle coordinate grid"
        >⊞ Grid</button>

        {selectedQ !== null && (
          <button className="zoom-btn zoom-del" onClick={() => onBoxDelete(selectedQ)} title="Delete selected box">
            🗑 Delete Q{selectedQ}
          </button>
        )}
      </div>

      <div className="canvas-scroll">
        <Stage
          ref={stageRef}
          width={stageW} height={stageH}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          style={{ cursor: drawing ? 'crosshair' : 'default', display: 'block' }}
        >
          <Layer>
            {/* Background image */}
            {bgImage && (
              <KonvaImage id="bg-image" image={bgImage} width={stageW} height={stageH} />
            )}

            {/* Grid overlay */}
            {gridElements}

            {/* Bounding boxes */}
            {questions.filter(q => q.has_image && q.bbox).map(q => {
              const [ox, oy, ow, oh] = q.bbox!;
              const xd = toDisp(ox), yd = toDisp(oy), wd = toDisp(ow), hd = toDisp(oh);
              const isSelected = selectedQ === q.q_no;
              return (
                <Group key={q.q_no}>
                  <Rect
                    id={`box-q${q.q_no}`}
                    x={xd} y={yd} width={wd} height={hd}
                    fill={isSelected ? SEL_FILL : BOX_FILL}
                    stroke={isSelected ? SEL_STROKE : BOX_STROKE}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    draggable
                    onClick={() => onSelectQ(q.q_no)}
                    onTap={() => onSelectQ(q.q_no)}
                    onDragEnd={e => {
                      const node = e.target;
                      onBoxChange(q.q_no, [toOrig(node.x()), toOrig(node.y()), toOrig(node.width()), toOrig(node.height())]);
                    }}
                    onTransformEnd={e => {
                      const node = e.target;
                      const sx = node.scaleX(), sy = node.scaleY();
                      node.scaleX(1); node.scaleY(1);
                      onBoxChange(q.q_no, [toOrig(node.x()), toOrig(node.y()), toOrig(node.width() * sx), toOrig(node.height() * sy)]);
                    }}
                  />

                  {/* Q label tag */}
                  <Rect x={xd} y={yd - (isSelected ? 18 : 16)} width={isSelected ? 52 : 40} height={isSelected ? 18 : 16}
                    fill={isSelected ? '#06b6d4' : '#7c3aed'} cornerRadius={[4,4,0,0]} listening={false} />
                  <Text x={xd + 4} y={yd - (isSelected ? 15 : 13)}
                    text={`Q${q.q_no}`} fontSize={isSelected ? 12 : 10} fontStyle="bold" fill="white" listening={false} />

                  {/* Coordinate tooltip when selected */}
                  {isSelected && (
                    <>
                      <Rect x={xd} y={yd + hd + 2} width={210} height={18}
                        fill="rgba(0,0,0,0.75)" cornerRadius={4} listening={false} />
                      <Text x={xd + 4} y={yd + hd + 5}
                        text={`x:${ox}  y:${oy}  w:${ow}  h:${oh}`}
                        fontSize={10} fill="#67e8f9" fontFamily="monospace" listening={false} />
                    </>
                  )}
                </Group>
              );
            })}

            {/* In-progress draw rect */}
            {newBox && newBox.w > 0 && (
              <Rect x={newBox.x} y={newBox.y} width={newBox.w} height={newBox.h}
                fill="rgba(6,182,212,0.12)" stroke="#06b6d4" strokeWidth={1.5} dash={[6,3]} listening={false} />
            )}

            {/* Draw size tooltip */}
            {tooltip && newBox && newBox.w > 20 && (
              <>
                <Rect x={tooltip.x} y={tooltip.y} width={90} height={18}
                  fill="rgba(0,0,0,0.72)" cornerRadius={4} listening={false} />
                <Text x={tooltip.x + 4} y={tooltip.y + 4}
                  text={tooltip.text} fontSize={11} fill="#67e8f9" fontFamily="monospace" listening={false} />
              </>
            )}

            {/* Transformer */}
            <Transformer
              ref={transformerRef}
              borderStroke="#06b6d4" anchorFill="#06b6d4" anchorStroke="#0f172a"
              anchorSize={9} anchorCornerRadius={3} rotateEnabled={false} borderDash={[4,2]}
            />
          </Layer>
        </Stage>
      </div>

      <p className="canvas-hint">
        Click box to select · Drag to move · Handles to resize · Del key to remove · Draw on blank area to add box
      </p>
    </div>
  );
}
