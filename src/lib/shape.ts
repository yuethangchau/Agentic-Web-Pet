import type { ApiEndpoint, Shape, ShapeField } from './types';

/**
 * JSON shape inference and code emission. Pure functions, no browser APIs — this
 * module is bundled into the page-world recorder as well as the worker.
 *
 * The whole feature rests on one rule: a shape carries key *names* and types and
 * nothing else. No value from a request or response is ever retained, so the
 * captured API map cannot contain credentials or personal data.
 */

const MAX_DEPTH = 6;
const MAX_FIELDS = 80;
const MAX_ITEMS = 20;

export function inferShape(value: unknown, depth = 0): Shape {
  if (value === null) return { t: 'null' };
  if (depth >= MAX_DEPTH) return { t: 'unknown' };

  if (Array.isArray(value)) {
    let of: Shape | null = null;
    for (const item of value.slice(0, MAX_ITEMS)) of = mergeShape(of, inferShape(item, depth + 1));
    return { t: 'array', of: of ?? { t: 'unknown' } };
  }

  switch (typeof value) {
    case 'string':
      return { t: 'string' };
    case 'number':
      return { t: 'number' };
    case 'boolean':
      return { t: 'boolean' };
    case 'object': {
      const fields: Record<string, ShapeField> = {};
      for (const [key, child] of Object.entries(value as object).slice(0, MAX_FIELDS)) {
        fields[key] = { shape: inferShape(child, depth + 1), optional: false };
      }
      return { t: 'object', fields };
    }
    default:
      return { t: 'unknown' };
  }
}

/** `null` means "nothing seen yet", which is why this takes and returns nullable. */
export function mergeShape(a: Shape | null, b: Shape | null): Shape | null {
  if (!a) return b;
  if (!b) return a;
  if (a.t === 'null') return nullable(b);
  if (b.t === 'null') return nullable(a);

  const flag = a.nullable === true || b.nullable === true;
  if (a.t === 'unknown') return mark(b, flag);
  if (b.t === 'unknown') return mark(a, flag);
  if (a.t !== b.t) return mark({ t: 'unknown' }, flag);

  if (a.t === 'array' && b.t === 'array') {
    return mark({ t: 'array', of: mergeShape(a.of, b.of) ?? { t: 'unknown' } }, flag);
  }

  if (a.t === 'object' && b.t === 'object') {
    const fields: Record<string, ShapeField> = {};
    for (const key of new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])) {
      const left = a.fields[key];
      const right = b.fields[key];
      if (left && right) {
        fields[key] = {
          shape: mergeShape(left.shape, right.shape) ?? { t: 'unknown' },
          optional: left.optional || right.optional
        };
      } else {
        // Absent from one sample, so it is optional from here on.
        fields[key] = { shape: (left ?? right).shape, optional: true };
      }
    }
    return mark({ t: 'object', fields }, flag);
  }

  if (a.t === 'string' || a.t === 'number' || a.t === 'boolean') return mark({ t: a.t }, flag);
  return mark({ t: 'unknown' }, flag);
}

const nullable = (shape: Shape): Shape => mark(shape, true);

function mark(shape: Shape, flag: boolean): Shape {
  return flag ? { ...shape, nullable: true } : shape;
}

/* ---------------- path templating ---------------- */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS = /^\d+$/;
const OPAQUE = /^[A-Za-z0-9_-]{20,}$/;

/**
 * Collapse identifier-looking segments so `/users/42` and `/users/43` are one route.
 * This is also what stops record ids — often the only value-like thing in a URL —
 * from being stored.
 */
export function templatePath(pathname: string): { path: string; params: string[] } {
  const params: string[] = [];
  const path = pathname
    .split('/')
    .map((segment) => {
      if (!segment) return segment;
      if (!DIGITS.test(segment) && !UUID.test(segment) && !OPAQUE.test(segment)) return segment;
      const name = params.length ? `id${params.length + 1}` : 'id';
      params.push(name);
      return `{${name}}`;
    })
    .join('/');
  return { path: path || '/', params };
}

/* ---------------- TypeScript emission ---------------- */

export function toTypeScript(endpoints: ApiEndpoint[]): string {
  if (!endpoints.length) return '// Nothing recorded yet.\n';

  const used = new Set<string>();
  const blocks = endpoints.map((endpoint) => {
    const base = uniqueName(interfaceName(endpoint), used);
    const head = `// ${endpoint.method} ${endpoint.origin}${endpoint.path}  ·  ${endpoint.calls} call${endpoint.calls === 1 ? '' : 's'}  ·  ${endpoint.statuses.join(', ') || '—'}`;
    const parts = [head];
    if (endpoint.request) parts.push(`export interface ${base}Request ${render(endpoint.request, 0)}`);
    if (endpoint.response) parts.push(`export interface ${base}Response ${render(endpoint.response, 0)}`);
    if (!endpoint.request && !endpoint.response) parts.push(`// no JSON body observed`);
    return parts.join('\n');
  });

  return `// Generated from traffic observed in the browser. Names and types only —\n// no request or response values were captured.\n\n${blocks.join('\n\n')}\n`;
}

/** An interface body must be an object; anything else is wrapped so the output compiles. */
function render(shape: Shape, depth: number): string {
  if (shape.t !== 'object') return `{\n  data: ${typeExpr(shape, depth)};\n}`;
  return typeExpr(shape, depth);
}

function typeExpr(shape: Shape, depth: number): string {
  const suffix = shape.nullable ? ' | null' : '';
  switch (shape.t) {
    case 'object': {
      const pad = '  '.repeat(depth + 1);
      const entries = Object.entries(shape.fields);
      if (!entries.length) return `Record<string, unknown>${suffix}`;
      const body = entries
        .map(([key, field]) => `${pad}${propName(key)}${field.optional ? '?' : ''}: ${typeExpr(field.shape, depth + 1)};`)
        .join('\n');
      return `{\n${body}\n${'  '.repeat(depth)}}${suffix}`;
    }
    case 'array': {
      const inner = typeExpr(shape.of, depth);
      const needsParens = shape.of.nullable === true || shape.of.t === 'object';
      return `${needsParens ? `(${inner})` : inner}[]${suffix}`;
    }
    case 'null':
      return 'null';
    case 'unknown':
      return 'unknown';
    default:
      return `${shape.t}${suffix}`;
  }
}

const SAFE_KEY = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const propName = (key: string): string => (SAFE_KEY.test(key) ? key : JSON.stringify(key));

function interfaceName(endpoint: ApiEndpoint): string {
  const words = endpoint.path
    .split('/')
    .filter((segment) => segment && !segment.startsWith('{'))
    .flatMap((segment) => segment.split(/[^A-Za-z0-9]+/));
  const name = [endpoint.method.toLowerCase(), ...words].map(pascal).join('');
  return /^[A-Za-z]/.test(name) ? name : `Endpoint${name}`;
}

const pascal = (word: string): string =>
  word ? word[0].toUpperCase() + word.slice(1).replace(/[^A-Za-z0-9]/g, '') : '';

function uniqueName(name: string, used: Set<string>): string {
  let candidate = name || 'Endpoint';
  for (let n = 2; used.has(candidate); n++) candidate = `${name}${n}`;
  used.add(candidate);
  return candidate;
}

/* ---------------- OpenAPI emission ---------------- */

/** One document per API host, which keeps `paths` unambiguous. */
export function toOpenAPI(host: string, endpoints: ApiEndpoint[]): string {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const endpoint of endpoints) {
    if (endpoint.kind === 'ws') continue;
    const method = endpoint.method.toLowerCase();
    const item = (paths[endpoint.path] ??= {});
    if (item[method]) continue; // same route seen twice; the merged one is already in

    item[method] = {
      summary: `${endpoint.method} ${endpoint.path}`,
      description: describe(endpoint),
      parameters: [
        ...endpoint.params.map((name) => ({
          name,
          in: 'path',
          required: true,
          schema: { type: 'string' }
        })),
        ...endpoint.query.map((name) => ({
          name,
          in: 'query',
          required: false,
          schema: { type: 'string' }
        }))
      ],
      ...(endpoint.request
        ? { requestBody: { content: { 'application/json': { schema: toJsonSchema(endpoint.request) } } } }
        : {}),
      responses: Object.fromEntries(
        (endpoint.statuses.length ? endpoint.statuses : [200]).map((status) => [
          String(status),
          {
            description: '',
            ...(endpoint.response && status < 400
              ? { content: { 'application/json': { schema: toJsonSchema(endpoint.response) } } }
              : {})
          }
        ])
      )
    };
  }

  const doc = {
    openapi: '3.1.0',
    info: {
      title: `${host} (observed)`,
      version: '0.0.0',
      description:
        'Reconstructed from traffic observed in the browser. Key names and types only — no ' +
        'request or response values were captured. Treat every type as a best guess from a ' +
        'small number of samples.'
    },
    servers: [{ url: `https://${host}` }],
    paths
  };
  return JSON.stringify(doc, null, 2);
}

function describe(endpoint: ApiEndpoint): string {
  const bits = [`${endpoint.calls} call${endpoint.calls === 1 ? '' : 's'} observed`];
  if (endpoint.ms) bits.push(`~${Math.round(endpoint.ms)}ms`);
  if (endpoint.auth.length) bits.push(`auth headers: ${endpoint.auth.join(', ')}`);
  return bits.join(' · ');
}

export function toJsonSchema(shape: Shape): Record<string, unknown> {
  const nullable = shape.nullable === true;
  const type = (name: string): string[] | string => (nullable ? [name, 'null'] : name);

  switch (shape.t) {
    case 'object': {
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, field] of Object.entries(shape.fields)) {
        properties[key] = toJsonSchema(field.shape);
        if (!field.optional) required.push(key);
      }
      return { type: type('object'), properties, ...(required.length ? { required } : {}) };
    }
    case 'array':
      return { type: type('array'), items: toJsonSchema(shape.of) };
    case 'null':
      return { type: 'null' };
    case 'unknown':
      return {};
    default:
      return { type: type(shape.t) };
  }
}

/** A compact, value-free rendering of the surface, for the model to read. */
export function outline(endpoints: ApiEndpoint[]): string {
  return endpoints
    .map((endpoint) => {
      const lines = [
        `${endpoint.method} ${endpoint.origin}${endpoint.path}  (${endpoint.calls}x, ${endpoint.statuses.join('/') || '?'})`
      ];
      if (endpoint.query.length) lines.push(`  query: ${endpoint.query.join(', ')}`);
      if (endpoint.auth.length) lines.push(`  auth headers: ${endpoint.auth.join(', ')}`);
      if (endpoint.request) lines.push(`  request: ${keyList(endpoint.request)}`);
      if (endpoint.response) lines.push(`  response: ${keyList(endpoint.response)}`);
      return lines.join('\n');
    })
    .join('\n');
}

function keyList(shape: Shape, depth = 0): string {
  if (depth > 2) return '…';
  if (shape.t === 'array') return `${keyList(shape.of, depth + 1)}[]`;
  if (shape.t !== 'object') return shape.t;
  const entries = Object.entries(shape.fields).slice(0, 24);
  return `{ ${entries.map(([key, field]) => `${key}: ${keyList(field.shape, depth + 1)}`).join(', ')} }`;
}
