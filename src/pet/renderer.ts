import type { Mesh } from './geometry';
import type { Mat4, Vec3 } from './math';
import { lookAt, multiply, normalMatrix, perspective } from './math';

/**
 * A small forward renderer built for one job: making a soft, rounded character read
 * well at side-panel size. Wrapped diffuse plus a hemisphere ambient and a rim pass
 * gives the toy-plastic look without needing shadow maps or any external library.
 */

export interface Material {
  color: Vec3;
  spec?: number;
  shine?: number;
  rim?: number;
  rimColor?: Vec3;
  emissive?: Vec3;
  alpha?: number;
  translucency?: number;
  ao?: number;
}

export interface GpuMesh {
  vao: WebGLVertexArrayObject;
  count: number;
}

export interface DrawItem {
  mesh: GpuMesh;
  matrix: Mat4;
  material: Material;
}

/** A soft ground decal: the contact shadow and the light pool the pet stands on. */
export interface Blob {
  mesh: GpuMesh;
  matrix: Mat4;
  color: Vec3;
  strength: number;
  falloff: number;
}

export interface Frame {
  eye: Vec3;
  target: Vec3;
  fov: number;
  lightDir: Vec3;
  lightColor: Vec3;
  sky: Vec3;
  ground: Vec3;
  backdrop: [Vec3, Vec3];
  glow: number;
  opaque: DrawItem[];
  blended: DrawItem[];
  blobs: Blob[];
  particles: Float32Array;
  particleCount: number;
}

/** Per-particle instance data: center(3) size(1) rotation(1) tile(1) color(3) alpha(1). */
export const PARTICLE_STRIDE = 10;

const SOLID_VS = `#version 300 es
in vec3 aPosition;
in vec3 aNormal;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform mat3 uNormalMat;
out vec3 vWorld;
out vec3 vNormal;
void main() {
  vec4 world = uModel * vec4(aPosition, 1.0);
  vWorld = world.xyz;
  vNormal = uNormalMat * aNormal;
  gl_Position = uViewProj * world;
}`;

const SOLID_FS = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
uniform vec3 uCam, uLightDir, uLightColor, uSky, uGround;
uniform vec3 uColor, uEmissive, uRimColor;
uniform float uSpec, uShine, uRim, uAlpha, uTranslucency, uAO;
out vec4 frag;

vec3 toLinear(vec3 c) { return pow(max(c, 0.0), vec3(2.2)); }

vec3 tonemap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(uCam - vWorld);
  vec3 L = normalize(uLightDir);
  vec3 base = toLinear(uColor);

  // Wrapped diffuse: light bends around the silhouette so nothing goes hard black.
  const float wrap = 0.45;
  float diff = clamp((dot(N, L) + wrap) / (1.0 + wrap), 0.0, 1.0);
  diff = diff * diff * (3.0 - 2.0 * diff);

  vec3 ambient = mix(toLinear(uGround), toLinear(uSky), 0.5 + 0.5 * N.y);
  float ao = mix(1.0, smoothstep(-0.6, 0.8, vWorld.y), uAO);

  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), uShine) * uSpec;
  float rim = pow(1.0 - max(dot(N, V), 0.0), 3.5) * uRim;
  float through = pow(max(dot(V, -L), 0.0), 2.0) * uTranslucency;

  vec3 lit = base * (ambient * ao + toLinear(uLightColor) * diff * ao)
    + base * through
    + toLinear(uLightColor) * spec
    + toLinear(uRimColor) * rim
    + toLinear(uEmissive);

  vec3 color = pow(tonemap(lit), vec3(1.0 / 2.2));
  float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  frag = vec4(color + (dither - 0.5) / 255.0, uAlpha);
}`;

const BACKDROP_VS = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const BACKDROP_FS = `#version 300 es
precision highp float;
in vec2 vUv;
uniform vec3 uTop, uBottom;
uniform float uGlow;
out vec4 frag;
void main() {
  vec3 color = mix(uBottom, uTop, smoothstep(0.0, 1.0, vUv.y));
  // A warm pool of light behind the character, then a vignette to frame it.
  float halo = 1.0 - smoothstep(0.0, 0.62, distance(vUv, vec2(0.5, 0.56)));
  color += uTop * halo * uGlow;
  color *= 1.0 - 0.28 * smoothstep(0.42, 1.05, distance(vUv, vec2(0.5)));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  frag = vec4(color + (grain - 0.5) / 220.0, 1.0);
}`;

const BLOB_VS = `#version 300 es
in vec3 aPosition;
uniform mat4 uViewProj;
uniform mat4 uModel;
out vec2 vLocal;
void main() {
  vLocal = aPosition.xz;
  gl_Position = uViewProj * uModel * vec4(aPosition, 1.0);
}`;

const BLOB_FS = `#version 300 es
precision highp float;
in vec2 vLocal;
uniform vec3 uColor;
uniform float uStrength, uFalloff;
out vec4 frag;
void main() {
  float a = pow(1.0 - clamp(length(vLocal), 0.0, 1.0), uFalloff) * uStrength;
  frag = vec4(uColor, a);
}`;

const PARTICLE_VS = `#version 300 es
in vec3 aCenter;
in vec4 aParams;
in vec4 aTint;
uniform mat4 uView;
uniform mat4 uViewProj;
out vec2 vUv;
out vec4 vTint;
void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0);
  float c = cos(aParams.y), s = sin(aParams.y);
  vec2 spun = vec2(corner.x * c - corner.y * s, corner.x * s + corner.y * c) * aParams.x;

  vec3 right = vec3(uView[0][0], uView[1][0], uView[2][0]);
  vec3 up = vec3(uView[0][1], uView[1][1], uView[2][1]);
  vec3 world = aCenter + right * spun.x + up * spun.y;

  float tile = aParams.z;
  vec2 cell = vec2(mod(tile, 4.0), floor(tile * 0.25));
  vUv = (corner * 0.5 + 0.5) * vec2(0.25, 0.5) + cell * vec2(0.25, 0.5);
  vTint = vec4(aTint.rgb, aParams.w);
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

const PARTICLE_FS = `#version 300 es
precision highp float;
in vec2 vUv;
in vec4 vTint;
uniform sampler2D uAtlas;
out vec4 frag;
void main() {
  vec4 texel = texture(uAtlas, vUv);
  if (texel.a < 0.01) discard;
  frag = vec4(vTint.rgb, texel.a * vTint.a);
}`;

interface Program {
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

export class PetRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly solid: Program;
  private readonly backdrop: Program;
  private readonly blob: Program;
  private readonly particle: Program;
  private readonly particleBuffer: WebGLBuffer;
  private readonly particleVao: WebGLVertexArrayObject;
  private readonly atlas: WebGLTexture;

  /** Last frame's camera matrix, so callers can project world points to the canvas. */
  viewProj: Mat4 = new Float32Array(16);

  constructor(canvas: HTMLCanvasElement, atlas: TexImageSource) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: false,
      powerPreference: 'low-power'
    });
    if (!gl) throw new Error('WebGL2 unavailable');
    this.gl = gl;

    this.solid = this.link(SOLID_VS, SOLID_FS, [
      'uViewProj', 'uModel', 'uNormalMat', 'uCam', 'uLightDir', 'uLightColor',
      'uSky', 'uGround', 'uColor', 'uEmissive', 'uRimColor',
      'uSpec', 'uShine', 'uRim', 'uAlpha', 'uTranslucency', 'uAO'
    ], MESH_ATTRIBUTES);
    this.backdrop = this.link(BACKDROP_VS, BACKDROP_FS, ['uTop', 'uBottom', 'uGlow'], []);
    this.blob = this.link(BLOB_VS, BLOB_FS, ['uViewProj', 'uModel', 'uColor', 'uStrength', 'uFalloff'], MESH_ATTRIBUTES);
    this.particle = this.link(PARTICLE_VS, PARTICLE_FS, ['uView', 'uViewProj', 'uAtlas'], PARTICLE_ATTRIBUTES);

    this.particleBuffer = required(gl.createBuffer(), 'particle buffer');
    this.particleVao = required(gl.createVertexArray(), 'particle vao');
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
    const stride = PARTICLE_STRIDE * 4;
    this.instanced(0, 3, stride, 0);
    this.instanced(1, 4, stride, 12);
    this.instanced(2, 4, stride, 28);
    gl.bindVertexArray(null);

    this.atlas = required(gl.createTexture(), 'atlas');
    gl.bindTexture(gl.TEXTURE_2D, this.atlas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    // No mipmaps: at low levels the four sprite cells would bleed into each other.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.enable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  upload(mesh: Mesh): GpuMesh {
    const gl = this.gl;
    const vao = required(gl.createVertexArray(), 'vao');
    gl.bindVertexArray(vao);

    const attach = (data: Float32Array, location: number): void => {
      gl.bindBuffer(gl.ARRAY_BUFFER, required(gl.createBuffer(), 'vertex buffer'));
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
    };
    attach(mesh.positions, 0);
    attach(mesh.normals, 1);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, required(gl.createBuffer(), 'index buffer'));
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    return { vao, count: mesh.indices.length };
  }

  /** Returns true when the drawing buffer changed size. */
  resize(cssWidth: number, cssHeight: number, dpr: number): boolean {
    const canvas = this.gl.canvas as HTMLCanvasElement;
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    if (canvas.width === width && canvas.height === height) return false;
    canvas.width = width;
    canvas.height = height;
    return true;
  }

  render(frame: Frame): void {
    const gl = this.gl;
    const canvas = gl.canvas as HTMLCanvasElement;
    const aspect = canvas.width / Math.max(1, canvas.height);

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const view = lookAt(frame.eye, frame.target);
    const viewProj = multiply(perspective(frame.fov, aspect, 0.1, 60), view);
    this.viewProj = viewProj;

    // Backdrop first, with depth off so it never occludes the character.
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(this.backdrop.program);
    gl.uniform3fv(this.backdrop.uniforms.uTop, frame.backdrop[0]);
    gl.uniform3fv(this.backdrop.uniforms.uBottom, frame.backdrop[1]);
    gl.uniform1f(this.backdrop.uniforms.uGlow, frame.glow);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);

    gl.enable(gl.BLEND);
    gl.depthMask(false);
    gl.useProgram(this.blob.program);
    gl.uniformMatrix4fv(this.blob.uniforms.uViewProj, false, viewProj);
    for (const blob of frame.blobs) {
      gl.uniformMatrix4fv(this.blob.uniforms.uModel, false, blob.matrix);
      gl.uniform3fv(this.blob.uniforms.uColor, blob.color);
      gl.uniform1f(this.blob.uniforms.uStrength, blob.strength);
      gl.uniform1f(this.blob.uniforms.uFalloff, blob.falloff);
      gl.bindVertexArray(blob.mesh.vao);
      gl.drawElements(gl.TRIANGLES, blob.mesh.count, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);

    gl.useProgram(this.solid.program);
    const u = this.solid.uniforms;
    gl.uniformMatrix4fv(u.uViewProj, false, viewProj);
    gl.uniform3fv(u.uCam, frame.eye);
    gl.uniform3fv(u.uLightDir, frame.lightDir);
    gl.uniform3fv(u.uLightColor, frame.lightColor);
    gl.uniform3fv(u.uSky, frame.sky);
    gl.uniform3fv(u.uGround, frame.ground);

    for (const item of frame.opaque) this.drawItem(item);

    gl.enable(gl.BLEND);
    gl.depthMask(false);
    for (const item of frame.blended) this.drawItem(item);

    if (frame.particleCount > 0) {
      gl.disable(gl.CULL_FACE);
      gl.useProgram(this.particle.program);
      gl.uniformMatrix4fv(this.particle.uniforms.uView, false, view);
      gl.uniformMatrix4fv(this.particle.uniforms.uViewProj, false, viewProj);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.atlas);
      gl.uniform1i(this.particle.uniforms.uAtlas, 0);
      gl.bindVertexArray(this.particleVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.particleBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, frame.particles, gl.DYNAMIC_DRAW);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, frame.particleCount);
      gl.bindVertexArray(null);
      gl.enable(gl.CULL_FACE);
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  private drawItem(item: DrawItem): void {
    const gl = this.gl;
    const u = this.solid.uniforms;
    const m = item.material;
    gl.uniformMatrix4fv(u.uModel, false, item.matrix);
    gl.uniformMatrix3fv(u.uNormalMat, false, normalMatrix(item.matrix));
    gl.uniform3fv(u.uColor, m.color);
    gl.uniform3fv(u.uEmissive, m.emissive ?? ZERO);
    gl.uniform3fv(u.uRimColor, m.rimColor ?? WHITE);
    gl.uniform1f(u.uSpec, m.spec ?? 0.25);
    gl.uniform1f(u.uShine, m.shine ?? 24);
    gl.uniform1f(u.uRim, m.rim ?? 0.2);
    gl.uniform1f(u.uAlpha, m.alpha ?? 1);
    gl.uniform1f(u.uTranslucency, m.translucency ?? 0);
    gl.uniform1f(u.uAO, m.ao ?? 0.5);
    gl.bindVertexArray(item.mesh.vao);
    gl.drawElements(gl.TRIANGLES, item.mesh.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  private instanced(location: number, size: number, stride: number, offset: number): void {
    const gl = this.gl;
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, stride, offset);
    gl.vertexAttribDivisor(location, 1);
  }

  private link(
    vertexSource: string,
    fragmentSource: string,
    names: string[],
    attributes: string[]
  ): Program {
    const gl = this.gl;
    const program = required(gl.createProgram(), 'program');
    gl.attachShader(program, this.compile(gl.VERTEX_SHADER, vertexSource));
    gl.attachShader(program, this.compile(gl.FRAGMENT_SHADER, fragmentSource));
    // Fixed slots let a single mesh VAO feed every program that draws it.
    attributes.forEach((name, index) => gl.bindAttribLocation(program, index, name));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'link failed');
    }
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of names) uniforms[name] = gl.getUniformLocation(program, name);
    return { program, uniforms };
  }

  private compile(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = required(gl.createShader(type), 'shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(shader) ?? 'compile failed');
    }
    return shader;
  }
}

const ZERO: Vec3 = [0, 0, 0];
const WHITE: Vec3 = [1, 1, 1];
const MESH_ATTRIBUTES = ['aPosition', 'aNormal'];
const PARTICLE_ATTRIBUTES = ['aCenter', 'aParams', 'aTint'];

function required<T>(value: T | null, what: string): T {
  if (value === null) throw new Error(`Could not create ${what}`);
  return value;
}
