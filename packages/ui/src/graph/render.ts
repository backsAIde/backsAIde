/**
 * Drawing the graph (6.5): WebGL for links and nodes (one draw call each, so 10,000 nodes stay fluid), a 2D canvas on
 * top for names, arrows and the highlighted node. Without WebGL (an old WebView) everything goes on the 2D canvas,
 * batched into a few paths.
 */

export interface View {
  /** Graph units to pixels: screen = graph * k + (tx, ty). */
  k: number;
  tx: number;
  ty: number;
}

export interface Frame {
  x: Float32Array;
  y: Float32Array;
  src: Int32Array;
  dst: Int32Array;
  /** RGBA per node, 0..1. */
  colors: Float32Array;
  /** Radius per node in graph units. */
  sizes: Float32Array;
  /** Nodes shown (time-lapse shows the first `count` by creation time; else all). */
  visible: Uint8Array | null;
  lineColor: [number, number, number, number];
  lineWidth: number;
}

const VS_LINE = `attribute vec2 p;uniform vec3 v;uniform vec2 s;void main(){vec2 q=p*v.x+v.yz;gl_Position=vec4(q.x/s.x*2.0-1.0,1.0-q.y/s.y*2.0,0.0,1.0);}`;
const FS_LINE = `precision mediump float;uniform vec4 c;void main(){gl_FragColor=c;}`;
const VS_POINT = `attribute vec2 p;attribute float r;attribute vec4 col;uniform vec3 v;uniform vec2 s;uniform float d;varying vec4 vc;void main(){vec2 q=p*v.x+v.yz;gl_Position=vec4(q.x/s.x*2.0-1.0,1.0-q.y/s.y*2.0,0.0,1.0);gl_PointSize=max(2.0,r*v.x*2.0*d);vc=col;}`;
const FS_POINT = `precision mediump float;varying vec4 vc;void main(){vec2 c=gl_PointCoord*2.0-1.0;float q=dot(c,c);if(q>1.0)discard;gl_FragColor=vec4(vc.rgb,vc.a*(1.0-smoothstep(0.8,1.0,q)));}`;

function compile(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram | null {
  const p = gl.createProgram();
  if (!p) return null;
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return null;
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
}

export class GraphPainter {
  private gl: WebGLRenderingContext | null = null;
  private line: WebGLProgram | null = null;
  private point: WebGLProgram | null = null;
  private buf: { lines: WebGLBuffer; pos: WebGLBuffer; size: WebGLBuffer; color: WebGLBuffer } | null = null;
  private lineData = new Float32Array(0);
  private posData = new Float32Array(0);
  readonly webgl: boolean;

  constructor(private readonly glCanvas: HTMLCanvasElement, private readonly overlay: HTMLCanvasElement) {
    const gl = glCanvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: false }) as WebGLRenderingContext | null;
    if (gl) {
      this.line = compile(gl, VS_LINE, FS_LINE);
      this.point = compile(gl, VS_POINT, FS_POINT);
      const lines = gl.createBuffer();
      const pos = gl.createBuffer();
      const size = gl.createBuffer();
      const color = gl.createBuffer();
      if (this.line && this.point && lines && pos && size && color) {
        this.gl = gl;
        this.buf = { lines, pos, size, color };
      }
    }
    this.webgl = this.gl !== null;
  }

  /** Below 1 while the picture moves on a slow device (a software renderer): fewer pixels, full size again at rest. */
  private quality = 1;
  private size = { w: 1, h: 1 };

  /** Canvas pixels per CSS pixel. */
  get ratio(): number {
    return Math.min(2, globalThis.devicePixelRatio || 1) * this.quality;
  }

  /** Changes the resolution (and keeps the size); true when it changed. */
  setQuality(q: number): boolean {
    if (q === this.quality) return false;
    this.quality = q;
    this.resize(this.size.w, this.size.h);
    return true;
  }

  /** Canvas sizes follow the element (and the screen's pixel density). */
  resize(w: number, h: number): void {
    this.size = { w, h };
    const d = this.ratio;
    for (const c of [this.glCanvas, this.overlay]) {
      c.width = Math.max(1, Math.round(w * d));
      c.height = Math.max(1, Math.round(h * d));
    }
  }

  /** New sizes or colours of the nodes (not every frame). */
  style(f: Frame): void {
    const gl = this.gl;
    if (!gl || !this.buf) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.size);
    gl.bufferData(gl.ARRAY_BUFFER, f.sizes, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf.color);
    gl.bufferData(gl.ARRAY_BUFFER, f.colors, gl.DYNAMIC_DRAW);
  }

  draw(f: Frame, v: View): void {
    if (this.gl) this.drawGl(this.gl, f, v);
    else this.draw2d(f, v);
  }

  private drawGl(gl: WebGLRenderingContext, f: Frame, v: View): void {
    const buf = this.buf;
    const line = this.line;
    const point = this.point;
    if (!buf || !line || !point) return;
    const d = this.ratio;
    const w = this.glCanvas.width;
    const h = this.glCanvas.height;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    const n = f.x.length;
    const m = f.src.length;
    // Links: two points each.
    if (this.lineData.length !== m * 4) this.lineData = new Float32Array(m * 4);
    const L = this.lineData;
    let used = 0;
    for (let e = 0; e < m; e++) {
      const a = f.src[e] as number;
      const b = f.dst[e] as number;
      if (f.visible && (!f.visible[a] || !f.visible[b])) continue;
      L[used++] = f.x[a] as number;
      L[used++] = f.y[a] as number;
      L[used++] = f.x[b] as number;
      L[used++] = f.y[b] as number;
    }
    gl.useProgram(line);
    gl.uniform3f(gl.getUniformLocation(line, 'v'), v.k * d, v.tx * d, v.ty * d);
    gl.uniform2f(gl.getUniformLocation(line, 's'), w, h);
    gl.uniform4f(gl.getUniformLocation(line, 'c'), ...f.lineColor);
    gl.lineWidth(Math.max(1, f.lineWidth));
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.lines);
    gl.bufferData(gl.ARRAY_BUFFER, L.subarray(0, used), gl.DYNAMIC_DRAW);
    const lp = gl.getAttribLocation(line, 'p');
    gl.enableVertexAttribArray(lp);
    gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.LINES, 0, used / 2);
    gl.disableVertexAttribArray(lp);
    // Nodes: one point each, round in the fragment shader.
    if (this.posData.length !== n * 2) this.posData = new Float32Array(n * 2);
    const P = this.posData;
    for (let i = 0; i < n; i++) {
      const hide = f.visible !== null && !f.visible[i];
      P[i * 2] = hide ? 1e9 : (f.x[i] as number);
      P[i * 2 + 1] = hide ? 1e9 : (f.y[i] as number);
    }
    gl.useProgram(point);
    gl.uniform3f(gl.getUniformLocation(point, 'v'), v.k * d, v.tx * d, v.ty * d);
    gl.uniform2f(gl.getUniformLocation(point, 's'), w, h);
    gl.uniform1f(gl.getUniformLocation(point, 'd'), 1);
    const attr = (name: string, b: WebGLBuffer, size: number): number => {
      const loc = gl.getAttribLocation(point, name);
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
      return loc;
    };
    gl.bindBuffer(gl.ARRAY_BUFFER, buf.pos);
    gl.bufferData(gl.ARRAY_BUFFER, P, gl.DYNAMIC_DRAW);
    const locs = [attr('p', buf.pos, 2), attr('r', buf.size, 1), attr('col', buf.color, 4)];
    gl.drawArrays(gl.POINTS, 0, n);
    for (const l of locs) gl.disableVertexAttribArray(l);
  }

  private draw2d(f: Frame, v: View): void {
    const ctx = this.overlay.getContext('2d');
    if (!ctx) return;
    const d = this.ratio;
    ctx.setTransform(d * v.k, 0, 0, d * v.k, d * v.tx, d * v.ty);
    const [r, g, b, a] = f.lineColor;
    ctx.strokeStyle = `rgba(${r * 255},${g * 255},${b * 255},${a})`;
    ctx.lineWidth = Math.max(0.5, f.lineWidth) / v.k;
    ctx.beginPath();
    for (let e = 0; e < f.src.length; e++) {
      const s = f.src[e] as number;
      const t = f.dst[e] as number;
      if (f.visible && (!f.visible[s] || !f.visible[t])) continue;
      ctx.moveTo(f.x[s] as number, f.y[s] as number);
      ctx.lineTo(f.x[t] as number, f.y[t] as number);
    }
    ctx.stroke();
    // Nodes batched by colour.
    const byColor = new Map<string, number[]>();
    for (let i = 0; i < f.x.length; i++) {
      if (f.visible && !f.visible[i]) continue;
      const c = `rgba(${Math.round((f.colors[i * 4] as number) * 255)},${Math.round((f.colors[i * 4 + 1] as number) * 255)},${Math.round((f.colors[i * 4 + 2] as number) * 255)},${f.colors[i * 4 + 3] as number})`;
      const list = byColor.get(c);
      if (list) list.push(i);
      else byColor.set(c, [i]);
    }
    for (const [c, list] of byColor) {
      ctx.fillStyle = c;
      ctx.beginPath();
      for (const i of list) {
        const rad = Math.max(1 / v.k, f.sizes[i] as number);
        ctx.moveTo((f.x[i] as number) + rad, f.y[i] as number);
        ctx.arc(f.x[i] as number, f.y[i] as number, rad, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
}

/** "#rrggbb" or "rgb(…)" to 0..1 values (theme colours come from CSS variables). */
export function parseColor(c: string, fallback: [number, number, number]): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(c.trim());
  if (hex) {
    const n = parseInt(hex[1] ?? '0', 16);
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(c.trim());
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255];
  return fallback;
}
