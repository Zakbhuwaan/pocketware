// Draws one or more reliefs (an item, or an outfit) with WebGL 1, which every iPhone supports.
import { buildRelief, gridSize, multiply, perspective, transform } from './relief.js';

const VS = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec2 aUv;
uniform mat4 uMVP; uniform mat4 uRot;
varying vec2 vUv; varying vec3 vN;
void main() { vUv = aUv; vN = (uRot * vec4(aNor, 0.0)).xyz; gl_Position = uMVP * vec4(aPos, 1.0); }`;

const FS = `
precision mediump float;
uniform sampler2D uTex; uniform float uGlint; uniform float uDim;
varying vec2 vUv; varying vec3 vN;
void main() {
  vec4 c = texture2D(uTex, vUv);
  if (c.a < 0.03) discard;
  vec3 base = c.rgb / c.a;
  vec3 n = normalize(vN);
  vec3 L = normalize(vec3(-0.45, 0.6, 0.75));
  float diff = max(dot(n, L), 0.0);
  float rim = pow(1.0 - max(n.z, 0.0), 2.0);
  float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 28.0);
  // The photo already has studio light baked in, so the 3D light only adds shape, gently.
  vec3 col = base * (0.74 + 0.36 * diff - 0.16 * rim) + spec * (0.06 + 0.55 * uGlint);
  float g = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(g), uDim * 0.8);
  float a = c.a * (1.0 - uDim * 0.4);
  gl_FragColor = vec4(col * a, a);
}`;

const cache = new WeakMap(); // cut-out blob -> Promise<{ bitmap, mesh }>

/** Decodes a cut-out and builds its relief once per blob. */
export function loadRelief(blob) {
  if (!cache.has(blob)) {
    cache.set(blob, (async () => {
      const bitmap = await createImageBitmap(blob);
      const [gw, gh] = gridSize(bitmap.width, bitmap.height);
      const c = document.createElement('canvas');
      c.width = gw; c.height = gh;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0, gw, gh);
      const px = ctx.getImageData(0, 0, gw, gh).data;
      const alpha = new Uint8Array(gw * gh);
      for (let i = 0; i < alpha.length; i++) alpha[i] = px[i * 4 + 3];
      return { bitmap, mesh: buildRelief(alpha, gw, gh) };
    })());
  }
  return cache.get(blob);
}

let support;
export function webglSupported() {
  if (support === undefined) {
    try { support = !!document.createElement('canvas').getContext('webgl'); } catch { support = false; }
  }
  return support;
}

export class ReliefRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true });
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    this.loc = Object.fromEntries(['aPos', 'aNor', 'aUv'].map((k) => [k, gl.getAttribLocation(p, k)]));
    this.uni = Object.fromEntries(['uMVP', 'uRot', 'uTex', 'uGlint', 'uDim'].map((k) => [k, gl.getUniformLocation(p, k)]));
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    this.layers = [];
  }

  /**
   * layers: [{ bitmap, mesh, scale?, offset?, dim?, back?: { bitmap, mesh } }]
   * A back view becomes a second relief turned 180° behind the front (sized to the front's height), so
   * together they close into a full shape that can be turned all the way round.
   */
  setLayers(layers) {
    const gl = this.gl;
    this.disposeLayers();
    const parts = layers.filter((l) => l.mesh).flatMap((l) => [
      { ...l, flip: false },
      ...(l.back?.mesh ? [{ ...l, bitmap: l.back.bitmap, mesh: l.back.mesh, flip: true, fit: l.mesh.height / l.back.mesh.height, isBack: true }] : []),
    ]);
    this.layers = parts.map((l) => {
      const buf = (data, target = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, gl.STATIC_DRAW); return b; };
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); // filter premultiplied: no key-colour fringe
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, l.bitmap);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const scale = (l.scale ?? 1) * (l.fit ?? 1), offset = l.offset ?? [0, 0, 0];
      const turn = transform({ yaw: l.flip ? 180 : 0 });
      return {
        isBack: !!l.isBack, turn,
        pos: buf(l.mesh.positions), nor: buf(l.mesh.normals), uv: buf(l.mesh.uvs), idx: buf(l.mesh.indices, gl.ELEMENT_ARRAY_BUFFER),
        count: l.mesh.indices.length, tex, dim: l.dim ? 1 : 0, piece: multiply(transform({}, offset, scale), turn),
        box: { top: offset[1] + (l.mesh.height * scale) / 2, bottom: offset[1] - (l.mesh.height * scale) / 2, half: (l.mesh.width * scale) / 2 },
      };
    });
    // Frame the fronts, with room for the turn.
    const fronts = this.layers.filter((l) => !l.isBack);
    const top = Math.max(...fronts.map((l) => l.box.top)), bottom = Math.min(...fronts.map((l) => l.box.bottom));
    this.frame = { cy: (top + bottom) / 2, h: top - bottom, w: 2 * Math.max(...fronts.map((l) => l.box.half)) };
  }

  draw(pose, { glint = 0, fill = 0.82 } = {}) {
    const gl = this.gl, c = this.canvas;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(c.clientWidth * dpr), H = Math.round(c.clientHeight * dpr);
    if (!W || !H || !this.layers.length) return;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const fov = 28, aspect = W / H, { cy, h, w } = this.frame;
    const half = Math.max(h / 2, w / 2 / aspect) / fill;
    const dist = half / Math.tan((fov * Math.PI) / 360) + 0.3;
    const rot = transform(pose);
    const vp = multiply(perspective(fov, aspect, 0.05, dist + 4), transform({}, [0, -cy + (pose.lift ?? 0), -dist]));
    gl.uniform1f(this.uni.uGlint, glint);
    for (const l of this.layers) {
      gl.uniformMatrix4fv(this.uni.uRot, false, multiply(rot, l.turn)); // normals in view space: light follows the camera
      gl.uniformMatrix4fv(this.uni.uMVP, false, multiply(vp, multiply(rot, l.piece)));
      gl.uniform1f(this.uni.uDim, l.dim);
      for (const [k, b, size] of [['aPos', l.pos, 3], ['aNor', l.nor, 3], ['aUv', l.uv, 2]]) {
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        gl.enableVertexAttribArray(this.loc[k]);
        gl.vertexAttribPointer(this.loc[k], size, gl.FLOAT, false, 0, 0);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, l.idx);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, l.tex);
      gl.uniform1i(this.uni.uTex, 0);
      gl.drawElements(gl.TRIANGLES, l.count, gl.UNSIGNED_SHORT, 0);
    }
  }

  disposeLayers() {
    const gl = this.gl;
    for (const l of this.layers) { [l.pos, l.nor, l.uv, l.idx].forEach((b) => gl.deleteBuffer(b)); gl.deleteTexture(l.tex); }
    this.layers = [];
  }

  dispose() {
    this.disposeLayers();
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
