// RFC 8785 (JCS) canonicalization matching @useorgx/agent-work-receipt without eagerly
// importing its Ajv validator schemas on every CLI/worker startup.
import crypto from 'node:crypto';

const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/u;

function hasUnpairedUtf16Surrogate(value) {
  if (typeof value.isWellFormed === 'function') return !value.isWellFormed();
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

function serializeCanonical(value, active, path, omitRootKey) {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'string') {
    if (hasUnpairedUtf16Surrogate(value)) {
      throw new TypeError(`RFC 8785 input contains an unpaired UTF-16 surrogate at ${path}.`);
    }
    return JSON.stringify(value);
  }
  if (type === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError(`RFC 8785 input contains a non-finite number at ${path}.`);
    }
    return JSON.stringify(value);
  }
  if (type !== 'object') {
    throw new TypeError(`RFC 8785 input contains a non-JSON value at ${path}.`);
  }
  if (active.has(value)) {
    throw new TypeError(`RFC 8785 input contains a cycle at ${path}.`);
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      const keys = Object.keys(value);
      for (let i = 0; i < keys.length; i += 1) {
        const key = keys[i];
        if (!ARRAY_INDEX_RE.test(key) || Number(key) >= value.length) {
          throw new TypeError(`RFC 8785 input contains a non-JSON array property at ${path}/${key}.`);
        }
      }
      const parts = new Array(value.length);
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index);
        if (!descriptor) {
          throw new TypeError(`RFC 8785 input contains a sparse array entry at ${path}/${index}.`);
        }
        if (!('value' in descriptor)) {
          throw new TypeError(`RFC 8785 input contains an accessor at ${path}/${index}.`);
        }
        parts[index] = serializeCanonical(descriptor.value, active, `${path}/${index}`, null);
      }
      return `[${parts.join(',')}]`;
    }
    if (!omitRootKey) {
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError(`RFC 8785 input contains a non-JSON object at ${path}.`);
      }
    }
    const rawKeys = Object.keys(value);
    const entries = [];
    for (let i = 0; i < rawKeys.length; i += 1) {
      const key = rawKeys[i];
      if (omitRootKey && key === omitRootKey) continue;
      if (hasUnpairedUtf16Surrogate(key)) {
        throw new TypeError(`RFC 8785 input contains an invalid object key at ${path}.`);
      }
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || !('value' in descriptor)) {
        throw new TypeError(`RFC 8785 input contains an accessor at ${path}/${key}.`);
      }
      entries.push([key, descriptor.value]);
    }
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const parts = new Array(entries.length);
    for (let i = 0; i < entries.length; i += 1) {
      const [key, item] = entries[i];
      const escaped = key.includes('~') || key.includes('/') ? key.replaceAll('~', '~0').replaceAll('/', '~1') : key;
      parts[i] = `${JSON.stringify(key)}:${serializeCanonical(item, active, `${path}/${escaped}`, null)}`;
    }
    return `{${parts.join(',')}}`;
  } finally {
    active.delete(value);
  }
}

/** Canonicalize an interoperable JSON value according to RFC 8785 (JCS). */
export function canonicalizeAgentWorkJson(value) {
  return serializeCanonical(value, new WeakSet(), '', null);
}

/** Canonical receipt content excludes only the entire root integrity member. */
export function canonicalizeAgentWorkReceiptContent(receipt) {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)) {
    throw new TypeError('RFC 8785 receipt input must be a JSON object.');
  }
  return serializeCanonical(receipt, new WeakSet(), '', 'integrity');
}

export const receiptFingerprint = (receipt) => crypto.createHash('sha256')
  .update(canonicalizeAgentWorkReceiptContent(receipt)).digest('hex');

/** Snapshot the JSON actually stored/sent. Re-hash after any redaction, review or graph enrichment. */
export function withIntegrity(receipt) {
  const value = JSON.parse(JSON.stringify(receipt));
  value.integrity = { content_hash: { algorithm: 'sha-256', encoding: 'hex', value: receiptFingerprint(value) } };
  return value;
}
