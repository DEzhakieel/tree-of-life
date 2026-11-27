import { useEffect, useRef, useState } from 'react';
import { WorldRenderer, type WorldRendererOptions } from '../render/worldRenderer.js';
import { Canvas2DRenderer } from '../render/canvas2dRenderer.js';
import { agents, intervene, requestAgentSummaries } from '../net/session.js';
import { useStore } from '../store/useStore.js';
import { topologyEdges } from '../render/topology.js';
import { SpawnDesigner } from './SpawnDesigner.js';

/** Pick an agent → open the genome inspector, fetching its genome on demand. */
function handlePick(agentId: number): void {
  const st = useStore.getState();
  st.setSelectedAgentId(agentId);
  if (!st.agentsMeta.has(agentId)) requestAgentSummaries();
}

export function SceneView() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<WorldRenderer | Canvas2DRenderer | null>(null);
  const showMinimap = useStore((s) => s.showMinimap);
  const connected = useStore((s) => s.connected);
  const world = useStore((s) => s.world);
  const [renderMode, setRenderMode] = useState<'loading' | '2d' | 'webgl'>('loading');

  useEffect(() => {
    const canvas = canvasRef.current;
    const minimap = minimapRef.current;
    if (!canvas || !minimap) return;

    const options: WorldRendererOptions = {
      canvas,
      minimapCanvas: minimap,
      agents,
      onPaint: (iv) => intervene(iv),
      onPick: handlePick,
      onZoomChange: (z) => useStore.getState().setCameraZoom(z),
    };

    const startCanvas2D = (target: HTMLCanvasElement) => {
      setRenderMode('2d');
      useStore.getState().setWebgl(false);
      const r = new Canvas2DRenderer({ ...options, canvas: target });
      rendererRef.current = r;
      return () => { r.destroy(); rendererRef.current = null; };
    };

    // Always attempt WebGL first; the previous pre-flight probe could return a
    // false negative (for example when a context was temporarily unavailable),
    // silently degrading a capable browser to the 2D path.
    try {
      const r = new WorldRenderer(options);
      rendererRef.current = r;
      setRenderMode('webgl');
      useStore.getState().setWebgl(true);
      return () => { r.destroy(); rendererRef.current = null; };
    } catch (err) {
      console.warn('WebGL unavailable — falling back to Canvas 2D', err);
      // Three may have claimed the canvas with a WebGL context before failing,
      // which would prevent a 2D context. Start from a clean canvas in that
      // case and keep the ref pointing at the element that is actually mounted.
      let target = canvas;
      if (!canvas.getContext('2d')) {
        const fresh = document.createElement('canvas');
        fresh.className = canvas.className;
        fresh.style.cssText = canvas.style.cssText;
        canvas.parentElement?.insertBefore(fresh, canvas);
        canvas.remove();
        canvasRef.current = fresh;
        target = fresh;
      }
      return startCanvas2D(target);
    }
  }, []);

  return (
    <div className="absolute inset-0">
      <canvas ref={canvasRef} className="h-full w-full cursor-crosshair" />
      {renderMode === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#03040c]">
          <div className="text-center">
            <div className="mb-3 inline-block h-8 w-8 animate-spin rounded-full border-2 border-emerald-400 border-t-transparent" />
            <div className="text-sm text-zinc-400">Starting simulation...</div>
          </div>
        </div>
      )}
      <div className="pointer-events-none absolute top-14 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5">
        {renderMode === '2d' && (
          <div
            className="rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-400 backdrop-blur-sm"
            title="WebGL 2 is unavailable in this browser — the simulation is rendering through Canvas 2D"
          >
            Canvas 2D renderer
          </div>
        )}
        {!connected && renderMode !== 'loading' && (
          <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-1 text-xs text-red-400 backdrop-blur-sm">
            Disconnected — worker may have crashed
          </div>
        )}
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-col items-start gap-2">
        {world && (
          <div
            className="rounded-md border border-white/10 bg-black/50 px-2 py-1 font-mono text-[10px] text-zinc-400"
            title={`${topologyEdges(world.substrate ? null : world.topology).desc}${
              world.substrate ? ' — substrate kernels are torus-only' : ''
            }`}
          >
            <span className="text-zinc-500">substrate</span>{' '}
            <span className="text-zinc-200">{world.substrate?.kind ?? 'agents'}</span>
            <span className="text-zinc-600"> · </span>
            <span className="text-zinc-500">boundary</span>{' '}
            <span className="text-zinc-200">{topologyEdges(world.substrate ? null : world.topology).label}</span>
            {world.environment && (
              <>
                <span className="text-zinc-600"> · </span>
                <span className="text-zinc-500">env</span> <span className="text-zinc-200">{world.environment}</span>
              </>
            )}
            {world.universe && (
              <>
                <span className="text-zinc-600"> · </span>
                <span className="text-zinc-500">gravity</span>{' '}
                <span className="text-zinc-200">
                  {world.universe.localGravity !== undefined ? `${world.universe.localGravity.toFixed(2)} m/s²` : 'default'}
                </span>
              </>
            )}
          </div>
        )}
        <div
          className="rounded-lg border border-white/10 bg-black/50 p-1 shadow-lg"
          style={{ display: showMinimap ? 'block' : 'none' }}
        >
          <canvas ref={minimapRef} />
        </div>
      </div>
      <SpawnDesigner />
    </div>
  );
}
