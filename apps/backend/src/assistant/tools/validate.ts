/**
 * The JSON Schema subset the assistant's tool inputs use, checked by the platform before a tool runs. The engine's
 * tool calls are untrusted model output: a missing, mistyped, extra or out-of-range field is answered with an error result and
 * nothing is called.
 *
 * Supported: type object with properties / required / additionalProperties false; string (minLength, maxLength, pattern, enum);
 * integer and number (minimum, maximum); boolean.
 */
export interface PropSchema {
  type: 'string' | 'integer' | 'number' | 'boolean';
  description?: string;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  enum?: readonly (string | number)[];
  minimum?: number;
  maximum?: number;
}

export interface ObjectSchema {
  type: 'object';
  properties: Record<string, PropSchema>;
  required?: readonly string[];
  additionalProperties: false;
}

export function validateInput(schema: ObjectSchema, input: unknown): { ok: true; value: Record<string, unknown> } | { ok: false; error: string } {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'the input must be an object' };
  const obj = input as Record<string, unknown>;
  for (const k of Object.keys(obj)) {
    if (!(k in schema.properties)) return { ok: false, error: `unknown field ${k.slice(0, 40)}` };
  }
  for (const r of schema.required ?? []) {
    if (obj[r] === undefined || obj[r] === null || obj[r] === '') return { ok: false, error: `missing field ${r}` };
  }
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(schema.properties)) {
    const v = obj[k];
    if (v === undefined || v === null) continue;
    switch (p.type) {
      case 'string': {
        if (typeof v !== 'string') return { ok: false, error: `${k} must be text` };
        const s = v.trim();
        if (p.minLength !== undefined && s.length < p.minLength) return { ok: false, error: `${k} is too short` };
        if (p.maxLength !== undefined && s.length > p.maxLength) return { ok: false, error: `${k} is too long` };
        if (p.pattern && !new RegExp(p.pattern).test(s)) return { ok: false, error: `${k} has the wrong form` };
        if (p.enum && !p.enum.includes(s)) return { ok: false, error: `${k} must be one of ${p.enum.join(', ')}` };
        out[k] = s;
        break;
      }
      case 'integer':
      case 'number': {
        const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
        if (typeof n !== 'number' || !Number.isFinite(n)) return { ok: false, error: `${k} must be a number` };
        if (p.type === 'integer' && !Number.isInteger(n)) return { ok: false, error: `${k} must be a whole number` };
        if (p.minimum !== undefined && n < p.minimum) return { ok: false, error: `${k} is below ${p.minimum}` };
        if (p.maximum !== undefined && n > p.maximum) return { ok: false, error: `${k} is above ${p.maximum}` };
        if (p.enum && !p.enum.includes(n)) return { ok: false, error: `${k} must be one of ${p.enum.join(', ')}` };
        out[k] = n;
        break;
      }
      case 'boolean':
        if (typeof v !== 'boolean') return { ok: false, error: `${k} must be true or false` };
        out[k] = v;
        break;
    }
  }
  return { ok: true, value: out };
}
