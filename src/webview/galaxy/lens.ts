/**
 * What the light goes through on its way to the screen. The galaxy is drawn with
 * more brightness than a screen can show; here bright things get a soft glow, and
 * everything is brought back into range without losing its colour. Light that adds
 * up would otherwise turn white, and colours mean something here.
 */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Camera, HalfFloatType, LinearFilter, Mesh, NoBlending, Scene, ShaderMaterial, Vector2, WebGLRenderTarget, type WebGLRenderer } from 'three';

/** Each level is half the size of the one before, so the glow reaches far for little work. */
const LEVELS = 5;

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** `uPick` keeps only what is bright, on the first level. */
const DOWN = /* glsl */ `
uniform sampler2D uFrom;
uniform vec2 uTexel;
uniform float uPick;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uFrom, vUv).rgb * 4.0;
  c += texture2D(uFrom, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture2D(uFrom, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture2D(uFrom, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture2D(uFrom, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c /= 8.0;
  float m = max(c.r, max(c.g, c.b));
  // Not above a limit either: one very bright pixel must not light up the whole view.
  c *= mix(1.0, smoothstep(0.08, 0.7, m) * min(1.0, 3.0 / max(m, 0.001)), uPick);
  gl_FragColor = vec4(c, 1.0);
}`;

const UP = /* glsl */ `
uniform sampler2D uFrom;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 c = vec3(0.0);
  c += texture2D(uFrom, vUv + uTexel * vec2(-1.0, 0.0)).rgb;
  c += texture2D(uFrom, vUv + uTexel * vec2(1.0, 0.0)).rgb;
  c += texture2D(uFrom, vUv + uTexel * vec2(0.0, -1.0)).rgb;
  c += texture2D(uFrom, vUv + uTexel * vec2(0.0, 1.0)).rgb;
  c += texture2D(uFrom, vUv + uTexel * vec2(-0.5, -0.5)).rgb * 2.0;
  c += texture2D(uFrom, vUv + uTexel * vec2(0.5, -0.5)).rgb * 2.0;
  c += texture2D(uFrom, vUv + uTexel * vec2(-0.5, 0.5)).rgb * 2.0;
  c += texture2D(uFrom, vUv + uTexel * vec2(0.5, 0.5)).rgb * 2.0;
  gl_FragColor = vec4(c / 12.0 * 0.85, 1.0);
}`;

const FINISH = /* glsl */ `
uniform sampler2D uFrom;
uniform sampler2D uGlow;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(uFrom, vUv).rgb + texture2D(uGlow, vUv).rgb * 0.3;
  float m = max(c.r, max(c.g, c.b));
  // Up to about half brightness nothing changes. Above that it bends towards 1, all colours alike.
  float bent = m < 0.55 ? m : 1.0 - 0.45 * exp(-(m - 0.55) / 0.45);
  c *= bent / max(m, 0.0001);
  // Only really bright things turn white.
  c = mix(c, vec3(bent), smoothstep(1.6, 7.0, m) * 0.55);
  vec2 q = vUv - 0.5;
  c *= 1.0 - dot(q, q) * 0.35;
  c += vec3(5.0, 6.0, 13.0) / 255.0;
  // A little noise hides the steps in dark gradients.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(c + (n - 0.5) / 255.0, 1.0);
}`;

const pass = (fragmentShader: string, uniforms: ShaderMaterial['uniforms'], add = false) =>
  new ShaderMaterial({ vertexShader: VERTEX, fragmentShader, uniforms, depthTest: false, depthWrite: false, transparent: add, blending: add ? AdditiveBlending : NoBlending });

export class Lens {
  private frame: WebGLRenderTarget;
  private levels: WebGLRenderTarget[] = [];
  private scene = new Scene();
  private camera = new Camera();
  private quad: Mesh<BufferGeometry, ShaderMaterial>;
  private down = pass(DOWN, { uFrom: { value: null }, uTexel: { value: new Vector2() }, uPick: { value: 1 } });
  private up = pass(UP, { uFrom: { value: null }, uTexel: { value: new Vector2() } }, true);
  private finish = pass(FINISH, { uFrom: { value: null }, uGlow: { value: null } });

  constructor(private renderer: WebGLRenderer, dpr: number) {
    const options = { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter };
    // Fine screens hide the edges by themselves.
    this.frame = new WebGLRenderTarget(1, 1, { ...options, samples: dpr >= 1.5 ? 0 : 4 });
    for (let i = 0; i < LEVELS; i++) this.levels.push(new WebGLRenderTarget(1, 1, { ...options, depthBuffer: false }));
    const triangle = new BufferGeometry();
    triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    this.quad = new Mesh(triangle, this.finish);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  /** In real pixels. */
  resize(w: number, h: number): void {
    this.frame.setSize(w, h);
    this.levels.forEach((l, i) => l.setSize(Math.max(1, w >> (i + 1)), Math.max(1, h >> (i + 1))));
  }

  private run(material: ShaderMaterial, from: WebGLRenderTarget, to: WebGLRenderTarget | null): void {
    material.uniforms.uFrom.value = from.texture;
    material.uniforms.uTexel?.value.set(1 / from.width, 1 / from.height);
    this.quad.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.scene, this.camera);
  }

  render(scene: Scene, camera: Camera): void {
    const { renderer, levels } = this;
    renderer.setRenderTarget(this.frame);
    renderer.autoClear = true;
    renderer.render(scene, camera);
    renderer.autoClear = false;
    levels.forEach((l, i) => {
      this.down.uniforms.uPick.value = i ? 0 : 1;
      this.run(this.down, i ? levels[i - 1] : this.frame, l);
    });
    for (let i = LEVELS - 1; i > 0; i--) this.run(this.up, levels[i], levels[i - 1]);
    this.finish.uniforms.uGlow.value = levels[0].texture;
    this.run(this.finish, this.frame, null);
  }

  dispose(): void {
    for (const t of [this.frame, ...this.levels]) t.dispose();
    for (const m of [this.down, this.up, this.finish]) m.dispose();
    this.quad.geometry.dispose();
  }
}
