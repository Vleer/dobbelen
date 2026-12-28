import React, { useEffect, useRef } from 'react';
import { TableScene } from '../pixi/TableScene';
import type { SceneUpdate } from '../pixi/types';

export type PixiTableProps = SceneUpdate;

const PixiTable: React.FC<PixiTableProps> = (props) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<TableScene | null>(null);
  const latestRef = useRef<PixiTableProps>(props);
  latestRef.current = props;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const scene = new TableScene(el);
    sceneRef.current = scene;
    let cancelled = false;

    scene
      .init()
      .then(() => {
        if (cancelled) {
          scene.destroy();
          return;
        }
        scene.update(latestRef.current);
      })
      .catch((err) => {
        console.error('Failed to initialise PixiJS table:', err);
      });

    return () => {
      cancelled = true;
      if (sceneRef.current === scene) sceneRef.current = null;
      scene.destroy();
    };
  }, []);

  useEffect(() => {
    if (sceneRef.current) {
      sceneRef.current.update(props);
    }
  });

  return (
    <div
      ref={containerRef}
      className="absolute inset-0 z-0"
      style={{ touchAction: 'none' }}
      aria-label="Game table"
      role="application"
    />
  );
};

export default PixiTable;
