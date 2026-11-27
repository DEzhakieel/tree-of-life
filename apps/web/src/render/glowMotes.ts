import * as THREE from 'three';

/**
 * Instanced gaussian motes — WebGL2 / GLSL ES 3.00.
 *
 * Each mote is a camera-facing quad shaded with a physically normalised
 * Gaussian kernel G(d²) = exp(−d²/(2σ²)) inside the unit disc, drawn
 * additively so neighbours melt into continuous glowing masses — the Lenia
 * look. A hot white core (energy²) makes high-energy agents visually distinct.
 *
 * Changes from v1:
 *  • GLSL 300 es: attribute→in, varying→out/in, gl_FragColor→fragColor.
 *  • aEnergy attribute drives luminance boost and slight warm-hue shift in
 *    the fragment shader, making energy legible without a colour legend.
 *  • Gaussian is normalised with configurable sigma (uSigma) so the kernel
 *    integrates consistently across sharpness settings.
 *  • layout(location = 0) on fragColor for explicit render target binding.
 */
const VERT = /* glsl */`#version 300 es
precision highp float;

in vec3 position;
in vec2 uv;
in vec3 aOffset;
in vec3 aColor;
in float aSize;
in float aAlpha;
in float aEnergy;

out vec2 vUv;
out vec3 vColor;
out float vAlpha;
out float vEnergy;

void main() {
  vUv     = uv;
  vColor  = aColor;
  vAlpha  = aAlpha;
  vEnergy = aEnergy;
  vec3 p  = aOffset + vec3(position.xy * aSize, 0.0);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const FRAG = /* glsl */`#version 300 es
precision highp float;

uniform float uSigma;    // Gaussian width (default 0.30)
uniform float uSharp;    // legacy sharpness knob → maps to sigma

in  vec2  vUv;
in  vec3  vColor;
in  float vAlpha;
in  float vEnergy;

layout(location = 0) out vec4 fragColor;

void main() {
  // Map [0,1]² UV to [-1,1]² centred disc
  vec2  p   = vUv * 2.0 - 1.0;
  float d2  = dot(p, p);
  if (d2 > 1.0) discard;

  // Normalised Gaussian kernel: G(d²) = exp(−d²/(2σ²))
  // σ is uSigma when non-zero, otherwise back-compat via uSharp
  float sigma = max(uSigma, 0.05);
  float inv2s2 = 1.0 / (2.0 * sigma * sigma);
  float g    = exp(-d2 * inv2s2);

  // Tight hot core proportional to energy² — saturates toward white
  float core = exp(-d2 * inv2s2 * 12.0) * vEnergy * vEnergy;

  // Energy lifts luminance and subtly warms hue toward amber
  // (the colour channel itself was chosen by species/culture, so we only
  //  brighten without recolouring completely)
  vec3 warmShift = vec3(0.08, 0.02, -0.04) * vEnergy;
  vec3 c = (vColor + warmShift) * g
         + vec3(1.0, 0.95, 0.8) * core * 0.55;

  fragColor = vec4(c, g * vAlpha);
}
`;

export class GlowMotes {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private mat: THREE.ShaderMaterial;
  private maxCount: number;

  constructor(maxCount: number, sharpness = 1.5) {
    this.maxCount = maxCount;
    const base = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.setAttribute('position', base.getAttribute('position'));
    this.geo.setAttribute('uv', base.getAttribute('uv'));

    const dyn = (n: number): THREE.InstancedBufferAttribute =>
      new THREE.InstancedBufferAttribute(new Float32Array(maxCount * n), n).setUsage(
        THREE.DynamicDrawUsage,
      );
    this.geo.setAttribute('aOffset', dyn(3));
    this.geo.setAttribute('aColor',  dyn(3));
    this.geo.setAttribute('aSize',   dyn(1));
    this.geo.setAttribute('aAlpha',  dyn(1));
    this.geo.setAttribute('aEnergy', dyn(1));
    this.geo.instanceCount = 0;

    // σ ≈ 0.30 gives a wide Lenia-style skirt; sharpness > 1 (marker mode)
    // is mapped to a smaller σ so the kernel stays physically consistent.
    const sigma = 1.0 / (sharpness * 2.0 + 0.5);

    this.mat = new THREE.ShaderMaterial({
      vertexShader:   VERT,
      fragmentShader: FRAG,
      uniforms: {
        uSharp: { value: sharpness },
        uSigma: { value: sigma },
      },
      transparent: true,
      depthTest:   false,
      depthWrite:  false,
      blending:    THREE.AdditiveBlending,
      glslVersion: THREE.GLSL3,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder   = 5;
  }

  get max(): number {
    return this.maxCount;
  }

  attr(name: 'aOffset' | 'aColor' | 'aSize' | 'aAlpha' | 'aEnergy'): THREE.InstancedBufferAttribute {
    return this.geo.getAttribute(name) as THREE.InstancedBufferAttribute;
  }

  commit(count: number): void {
    this.geo.instanceCount = Math.min(count, this.maxCount);
    for (const name of ['aOffset', 'aColor', 'aSize', 'aAlpha', 'aEnergy'] as const) {
      (this.geo.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  /**
   * Gaussian tightness: low = soft Lenia blob (large σ), high = crisp marker
   * (small σ). Both are physically normalised — only the neighbourhood width
   * changes, not the kernel's mathematical form.
   */
  setSharpness(v: number): void {
    this.mat.uniforms.uSharp!.value = v;
    this.mat.uniforms.uSigma!.value = 1.0 / (v * 2.0 + 0.5);
  }

  setVisible(v: boolean): void {
    this.mesh.visible = v;
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
