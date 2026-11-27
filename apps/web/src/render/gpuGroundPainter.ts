import * as THREE from 'three';
import type { WorldParams } from '@fractal-life/shared';
import type { AgentBuffer } from '../net/agentBuffer.js';

/**
 * GPU-side ground painter — WebGL2 / GLSL ES 3.00.
 *
 * Replaces the CPU-loop 128×128 spatial-binning in groundPainter.ts with a
 * two-pass GPU pipeline:
 *
 *   Pass 1 (Accumulate): render one point-sprite per agent into a floating-
 *   point FBO using additive blending.  Each sprite writes (count=1, energy,
 *   meme, 1) into RGBA32F.  At density N the FBO cell holds
 *   (N, ΣE, Σmeme, N).
 *
 *   Pass 2 (Resolve): a full-screen quad reads the accumulation FBO and maps
 *   the per-cell statistics to the same colour palette as the CPU painter, then
 *   writes into an RGBA8 render target that EvolvedTerrain uses as its texture.
 *
 * The pipeline runs entirely on the GPU; no agent loop runs on the JS thread
 * beyond copying positions into a Float32Array.
 *
 * Fallback: if the browser does not support EXT_color_buffer_float (required
 * for the RGBA32F accumulation target), `supported` is set to false and the
 * caller should fall back to the CPU GroundPainter.
 */

export const GPU_GROUND_SIZE = 128;

// ---------------------------------------------------------------------------
// Pass 1 — Accumulate: one additive point per agent
// ---------------------------------------------------------------------------
const ACCUM_VERT = /* glsl */`#version 300 es
precision highp float;

in float aX;
in float aY;
in float aEnergy;
in float aMeme;

uniform float uWorldMin;    // complex-plane minimum (reMin)
uniform float uWorldScale;  // complex-plane extent

out vec4 vPayload;

void main() {
  // Map agent world-position → NDC in [-1, 1]
  float nx = (aX - uWorldMin) / uWorldScale * 2.0 - 1.0;
  float ny = (aY - uWorldMin) / uWorldScale * 2.0 - 1.0;
  gl_Position  = vec4(nx, ny, 0.0, 1.0);
  gl_PointSize = 1.0;
  // Accumulate (count=1, energy, meme, sentinel=1) per cell via additive blending
  vPayload = vec4(1.0, aEnergy, aMeme, 1.0);
}
`;

const ACCUM_FRAG = /* glsl */`#version 300 es
precision highp float;
in  vec4 vPayload;
layout(location = 0) out vec4 fragAccum;
void main() {
  fragAccum = vPayload;
}
`;

// ---------------------------------------------------------------------------
// Pass 2 — Resolve: read accumulation FBO → palette RGBA8
// ---------------------------------------------------------------------------
const RESOLVE_VERT = /* glsl */`#version 300 es
precision highp float;
in vec2 position;
out vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const RESOLVE_FRAG = /* glsl */`#version 300 es
precision highp float;

uniform sampler2D uAccum;
uniform int       uLayer;      // 0=density, 1=energy, 2=culture
uniform float     uMaxCount;
uniform float     uMaxEnergy;

in  vec2 vUv;
layout(location = 0) out vec4 fragColor;

// HSL → RGB (matches the CPU painter's hslToRgb exactly)
vec3 hsl2rgb(float h, float s, float l) {
  float c  = (1.0 - abs(2.0 * l - 1.0)) * s;
  float hp = mod(h / 60.0, 6.0);
  float x  = c * (1.0 - abs(mod(hp, 2.0) - 1.0));
  vec3 rgb;
  if      (hp < 1.0) rgb = vec3(c, x, 0.0);
  else if (hp < 2.0) rgb = vec3(x, c, 0.0);
  else if (hp < 3.0) rgb = vec3(0.0, c, x);
  else if (hp < 4.0) rgb = vec3(0.0, x, c);
  else if (hp < 5.0) rgb = vec3(x, 0.0, c);
  else               rgb = vec3(c, 0.0, x);
  float m = l - c * 0.5;
  return clamp(rgb + m, 0.0, 1.0);
}

void main() {
  vec4  acc    = texture(uAccum, vUv);
  float count  = acc.r;
  if (count < 0.5) { fragColor = vec4(0.0); return; }

  float countT  = count / max(uMaxCount, 1.0);
  float avgE    = acc.g / count;
  float avgMeme = acc.b / count;

  vec3 col;
  if (uLayer == 1) {
    // Energy: barren ochre → lush green → hot amber
    float t = avgE / max(uMaxEnergy, 0.001);
    col = hsl2rgb(105.0 - t * 65.0, 0.85, 0.1 + t * 0.7);
  } else if (uLayer == 2) {
    // Culture: hue from average meme tag
    col = hsl2rgb(avgMeme * 360.0, 0.7, 0.28 + countT * 0.5);
  } else {
    // Density (default): deep indigo → electric blue → near-white
    col = hsl2rgb(215.0 - countT * 35.0, 0.85, 0.1 + countT * 0.75);
  }

  float alpha = clamp(80.0 / 255.0 + countT * 175.0 / 255.0, 0.0, 1.0);
  fragColor = vec4(col, alpha);
}
`;

// ---------------------------------------------------------------------------
// GpuGroundPainter
// ---------------------------------------------------------------------------
export class GpuGroundPainter {
  /** Whether the GPU path is usable in this browser. */
  readonly supported: boolean;

  private renderer: THREE.WebGLRenderer;
  private params: WorldParams;

  private accumRT:   THREE.WebGLRenderTarget;
  private resolveRT: THREE.WebGLRenderTarget;

  private accumGeo:  THREE.BufferGeometry;
  private accumMat:  THREE.RawShaderMaterial;
  private accumMesh: THREE.Points;

  private resolveScene:  THREE.Scene;
  private resolveCamera: THREE.OrthographicCamera;
  private resolveMat:    THREE.RawShaderMaterial;

  private maxAgents: number;
  private aXBuf:      THREE.BufferAttribute;
  private aYBuf:      THREE.BufferAttribute;
  private aEnergyBuf: THREE.BufferAttribute;
  private aMemeBuf:   THREE.BufferAttribute;

  constructor(renderer: THREE.WebGLRenderer, params: WorldParams, maxAgents: number) {
    this.renderer  = renderer;
    this.params    = params;
    this.maxAgents = maxAgents;

    // Test float colour-buffer support (required for RGBA32F accumulation)
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const hasColorBufferFloat = !!gl.getExtension('EXT_color_buffer_float');

    if (!hasColorBufferFloat) {
      this.supported = false;
      // Stubs so the class is always safely constructed
      this.accumRT   = new THREE.WebGLRenderTarget(1, 1);
      this.resolveRT = new THREE.WebGLRenderTarget(1, 1);
      this.accumGeo  = new THREE.BufferGeometry();
      this.accumMat  = new THREE.RawShaderMaterial();
      this.accumMesh = new THREE.Points();
      this.resolveMat    = new THREE.RawShaderMaterial();
      this.resolveScene  = new THREE.Scene();
      this.resolveCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
      this.aXBuf      = new THREE.BufferAttribute(new Float32Array(0), 1);
      this.aYBuf      = new THREE.BufferAttribute(new Float32Array(0), 1);
      this.aEnergyBuf = new THREE.BufferAttribute(new Float32Array(0), 1);
      this.aMemeBuf   = new THREE.BufferAttribute(new Float32Array(0), 1);
      return;
    }
    this.supported = true;

    const N = GPU_GROUND_SIZE;

    // Accumulation FBO: RGBA32F, additive blending accumulates agent stats
    this.accumRT = new THREE.WebGLRenderTarget(N, N, {
      type:          THREE.FloatType,
      format:        THREE.RGBAFormat,
      minFilter:     THREE.NearestFilter,
      magFilter:     THREE.NearestFilter,
      depthBuffer:   false,
      stencilBuffer: false,
    });

    // Resolve FBO: RGBA8 (matches what EvolvedTerrain's DataTexture expects)
    this.resolveRT = new THREE.WebGLRenderTarget(N, N, {
      type:          THREE.UnsignedByteType,
      format:        THREE.RGBAFormat,
      minFilter:     THREE.NearestFilter,
      magFilter:     THREE.NearestFilter,
      depthBuffer:   false,
      stencilBuffer: false,
    });

    // --- Accumulation geometry: one point per agent ---
    this.aXBuf      = new THREE.BufferAttribute(new Float32Array(maxAgents), 1).setUsage(THREE.DynamicDrawUsage);
    this.aYBuf      = new THREE.BufferAttribute(new Float32Array(maxAgents), 1).setUsage(THREE.DynamicDrawUsage);
    this.aEnergyBuf = new THREE.BufferAttribute(new Float32Array(maxAgents), 1).setUsage(THREE.DynamicDrawUsage);
    this.aMemeBuf   = new THREE.BufferAttribute(new Float32Array(maxAgents), 1).setUsage(THREE.DynamicDrawUsage);

    this.accumGeo = new THREE.BufferGeometry();
    this.accumGeo.setAttribute('aX',      this.aXBuf);
    this.accumGeo.setAttribute('aY',      this.aYBuf);
    this.accumGeo.setAttribute('aEnergy', this.aEnergyBuf);
    this.accumGeo.setAttribute('aMeme',   this.aMemeBuf);

    this.accumMat = new THREE.RawShaderMaterial({
      vertexShader:   ACCUM_VERT,
      fragmentShader: ACCUM_FRAG,
      uniforms: {
        uWorldMin:   { value: params.centerX - params.worldScale / 2 },
        uWorldScale: { value: params.worldScale },
      },
      transparent: true,
      blending:    THREE.AdditiveBlending,
      depthTest:   false,
      depthWrite:  false,
      glslVersion: THREE.GLSL3,
    });

    this.accumMesh = new THREE.Points(this.accumGeo, this.accumMat);
    this.accumMesh.frustumCulled = false;

    // --- Resolve quad ---
    const quadGeo = new THREE.BufferGeometry();
    quadGeo.setAttribute('position', new THREE.BufferAttribute(
      new Float32Array([-1, -1,  1, -1,  -1,  1,  1,  1]), 2,
    ));
    quadGeo.setIndex([0, 1, 2, 1, 3, 2]);

    this.resolveMat = new THREE.RawShaderMaterial({
      vertexShader:   RESOLVE_VERT,
      fragmentShader: RESOLVE_FRAG,
      uniforms: {
        uAccum:     { value: this.accumRT.texture },
        uLayer:     { value: 0 },
        uMaxCount:  { value: 1.0 },
        uMaxEnergy: { value: 1.0 },
      },
      depthTest:   false,
      depthWrite:  false,
      glslVersion: THREE.GLSL3,
    });

    const resolveMesh = new THREE.Mesh(quadGeo, this.resolveMat);
    resolveMesh.frustumCulled = false;
    this.resolveScene  = new THREE.Scene();
    this.resolveScene.add(resolveMesh);
    this.resolveCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  /**
   * Run the two-pass GPU paint for the given layer index (0=density, 1=energy, 2=culture).
   * Returns the resolved texture (RGBA8, GPU_GROUND_SIZE²).
   */
  paint(agents: AgentBuffer, layerIndex: number): THREE.Texture {
    if (!this.supported) return this.resolveRT.texture;

    const count = Math.min(agents.count, this.maxAgents);
    let maxEnergy = 0.001;

    const aX = this.aXBuf.array as Float32Array;
    const aY = this.aYBuf.array as Float32Array;
    const aE = this.aEnergyBuf.array as Float32Array;
    const aM = this.aMemeBuf.array as Float32Array;

    for (let i = 0; i < count; i++) {
      aX[i] = agents.x[i]!;
      aY[i] = agents.y[i]!;
      aE[i] = agents.energy[i]!;
      aM[i] = agents.meme[i]!;
      if (aE[i]! > maxEnergy) maxEnergy = aE[i]!;
    }

    // Rough max-count per cell: average occupancy × headroom factor
    const cellCount = GPU_GROUND_SIZE * GPU_GROUND_SIZE;
    const maxCount  = Math.max(1, (count / cellCount) * 10);

    this.aXBuf.needsUpdate      = true;
    this.aYBuf.needsUpdate      = true;
    this.aEnergyBuf.needsUpdate = true;
    this.aMemeBuf.needsUpdate   = true;
    this.accumGeo.setDrawRange(0, count);

    // Save renderer state
    const prevTarget = this.renderer.getRenderTarget();
    const prevClearColor = new THREE.Color();
    const prevClearAlpha = this.renderer.getClearAlpha();
    this.renderer.getClearColor(prevClearColor);

    // Pass 1: accumulate into float FBO
    this.renderer.setRenderTarget(this.accumRT);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear(true, false, false);
    const accScene = new THREE.Scene();
    accScene.add(this.accumMesh);
    const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.renderer.render(accScene, ortho);
    accScene.remove(this.accumMesh);

    // Pass 2: resolve into RGBA8
    this.resolveMat.uniforms.uLayer!.value     = layerIndex;
    this.resolveMat.uniforms.uMaxCount!.value  = maxCount;
    this.resolveMat.uniforms.uMaxEnergy!.value = maxEnergy;
    this.renderer.setRenderTarget(this.resolveRT);
    this.renderer.clear(true, false, false);
    this.renderer.render(this.resolveScene, this.resolveCamera);

    // Restore renderer state
    this.renderer.setRenderTarget(prevTarget);
    this.renderer.setClearColor(prevClearColor, prevClearAlpha);

    return this.resolveRT.texture;
  }

  dispose(): void {
    this.accumRT.dispose();
    this.resolveRT.dispose();
    this.accumGeo.dispose();
    this.accumMat.dispose();
    this.resolveMat.dispose();
  }
}
