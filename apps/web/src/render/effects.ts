import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';

/** Render pass pipeline: base render + bloom for the population glow.
 *
 * The bloom threshold is exposed so callers can drive it dynamically —
 * tying it to population density lets the glow field bloom everywhere when
 * the population is large (additive motes are bright) and self-suppress when
 * the world is sparse, avoiding the fixed 0.85 threshold that left most of the
 * mote field below the bloom cutoff at typical population levels.
 */
export function createEffects(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  size: { w: number; h: number },
): { composer: EffectComposer; bloom: UnrealBloomPass; setSize: (w: number, h: number) => void; dispose: () => void } {
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  // threshold=0.4: low enough that additive mote fields bloom, high enough
  // that the dark terrain background is not boosted.
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.w, size.h), 1.1, 0.6, 0.4);
  composer.addPass(bloom);
  return {
    composer,
    bloom,
    setSize: (w, h) => {
      composer.setSize(w, h);
      bloom.setSize(w, h);
    },
    dispose: () => composer.dispose(),
  };
}
