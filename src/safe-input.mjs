// Defensive fail-closed input inspection helpers.
// Guards all untrusted object/array/prototype operations inside try/catch,
// rejects -0, NaN, Infinity, revoked Proxies, throwing getters, throwing .length
// Proxies, sparse arrays, exotic built-ins (incl. Real-Node-20 DOMException,
// WeakRef, FinalizationRegistry, URL/WebIDL, iterators, Symbol.toStringTag
// spoofing), and prototype-pollution keys with zero Object.prototype mutation.
// Apache-2.0.
import { types as nodeTypes } from 'node:util';

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const MAX_SAFE_ARRAY_ITEMS = 10_000;
const DENSE_SCAN_THRESHOLD = 256;
const OBJ_HAS_OWN = Object.prototype.hasOwnProperty;
const OBJ_TO_STRING = Object.prototype.toString;
const REFLECT_APPLY = Reflect.apply;
const NOOP = () => {};
const WEAK_PROBE = {};
const PROMISE_THEN = Promise.prototype.then;

const WELL_KNOWN_SYMBOLS = new Set(
  Object.getOwnPropertyNames(Symbol)
    .map((key) => Symbol[key])
    .filter((item) => typeof item === 'symbol')
);

function getterOf(proto, key) {
  if (!proto || typeof proto !== 'object') return undefined;
  return Object.getOwnPropertyDescriptor(proto, key)?.get;
}

const DOM_EXCEPTION_PROTO =
  typeof DOMException === 'function' &&
  typeof DOMException.prototype === 'object' &&
  DOMException.prototype !== null
    ? DOMException.prototype
    : undefined;

const DOM_EXCEPTION_GETTER = (() => {
  if (typeof DOMException !== 'function' || !DOM_EXCEPTION_PROTO) return undefined;
  let strippedNull;
  let strippedObj;
  try {
    strippedNull = Object.setPrototypeOf(new DOMException(''), null);
    strippedObj = Object.setPrototypeOf(new DOMException(''), Object.prototype);
  } catch {
    return undefined;
  }
  const plainEmpty = {};
  const plainFields = { name: 'x', message: 'y', code: 1 };
  for (const key of ['name', 'message', 'code']) {
    const getter = getterOf(DOM_EXCEPTION_PROTO, key);
    if (!getter) continue;
    let throwsEmpty = false;
    try { REFLECT_APPLY(getter, plainEmpty, []); } catch { throwsEmpty = true; }
    if (!throwsEmpty) continue;
    let throwsFields = false;
    try { REFLECT_APPLY(getter, plainFields, []); } catch { throwsFields = true; }
    if (!throwsFields) continue;
    try {
      REFLECT_APPLY(getter, strippedNull, []);
      REFLECT_APPLY(getter, strippedObj, []);
      return getter;
    } catch {
      // getter does not succeed on stripped DOMException
    }
  }
  return undefined;
})();

const DOM_EXCEPTION_BRAND_SYMBOLS = (() => {
  if (typeof DOMException !== 'function') return [];
  try {
    return Object.getOwnPropertySymbols(new DOMException('')).filter(
      (sym) => Symbol.keyFor(sym) === undefined && !WELL_KNOWN_SYMBOLS.has(sym)
    );
  } catch {
    return [];
  }
})();

const EXTRA_PROBES = [
  [DOM_EXCEPTION_GETTER, []],
  [typeof WeakRef === 'function' ? WeakRef.prototype.deref : undefined, []],
  [typeof FinalizationRegistry === 'function' ? FinalizationRegistry.prototype.unregister : undefined, [WEAK_PROBE]],
  [typeof URL === 'function' ? getterOf(URL.prototype, 'href') : undefined, []],
  [typeof URLSearchParams === 'function' ? URLSearchParams.prototype.has : undefined, ['']],
  [typeof AbortController === 'function' ? getterOf(AbortController.prototype, 'signal') : undefined, []],
  [typeof AbortSignal === 'function' ? getterOf(AbortSignal.prototype, 'aborted') : undefined, []],
  [typeof Blob === 'function' ? getterOf(Blob.prototype, 'size') : undefined, []],
  [typeof Headers === 'function' ? Headers.prototype.has : undefined, ['x']],
  [typeof FormData === 'function' ? FormData.prototype.has : undefined, ['x']],
  [typeof Request === 'function' ? getterOf(Request.prototype, 'url') : undefined, []],
  [typeof Response === 'function' ? getterOf(Response.prototype, 'status') : undefined, []],
  [(() => { try { return Object.getPrototypeOf(new Map().entries())?.next; } catch { return undefined; } })(), []],
  [(() => { try { return Object.getPrototypeOf(new Set().values())?.next; } catch { return undefined; } })(), []],
  [(() => { try { return Object.getPrototypeOf([].values())?.next; } catch { return undefined; } })(), []],
  [(() => { try { return Object.getPrototypeOf(''[Symbol.iterator]())?.next; } catch { return undefined; } })(), []],
  [(() => { try { return Object.getPrototypeOf((function* () {})())?.return; } catch { return undefined; } })(), []],
];

export function safeIsArray(value) {
  try { return Array.isArray(value); } catch { return false; }
}

export function safeGetProto(value) {
  try { return { ok: true, proto: Object.getPrototypeOf(value) }; } catch { return { ok: false, proto: null }; }
}

export function safeOwnKeys(value) {
  try { return { ok: true, keys: Reflect.ownKeys(value) }; } catch { return { ok: false, keys: [] }; }
}

export function safeGet(obj, key) {
  try {
    if (!REFLECT_APPLY(OBJ_HAS_OWN, obj, [key])) {
      return { ok: false, missing: true, value: undefined };
    }
    return { ok: true, missing: false, value: obj[key] };
  } catch {
    return { ok: false, missing: false, value: undefined };
  }
}

export function safeArrayLength(arr, maxLen = MAX_SAFE_ARRAY_ITEMS) {
  if (!safeIsArray(arr)) return { ok: false, length: 0, reason: 'not-an-array' };
  let len;
  try { len = arr.length; } catch { return { ok: false, length: 0, reason: 'array-length-threw' }; }
  const num = safeFiniteNumber(len);
  if (!num.ok || !Number.isInteger(num.value) || num.value < 0 || num.value > maxLen) {
    return { ok: false, length: 0, reason: 'invalid-or-unbounded-array-length' };
  }
  if (num.value > 0) {
    try {
      if (!REFLECT_APPLY(OBJ_HAS_OWN, arr, [0]) || !REFLECT_APPLY(OBJ_HAS_OWN, arr, [num.value - 1])) {
        return { ok: false, length: 0, reason: 'sparse-array' };
      }
      if (num.value > DENSE_SCAN_THRESHOLD && Object.getOwnPropertyNames(arr).length < num.value + 1) {
        return { ok: false, length: 0, reason: 'sparse-array' };
      }
    } catch {
      return { ok: false, length: 0, reason: 'array-probe-threw' };
    }
  }
  return { ok: true, length: num.value };
}

export function safeArrayItem(arr, index, expectedLen) {
  try {
    if (expectedLen !== undefined && !Object.is(arr.length, expectedLen)) {
      return { ok: false, value: undefined };
    }
    if (!REFLECT_APPLY(OBJ_HAS_OWN, arr, [index])) return { ok: false, value: undefined };
    const value = arr[index];
    if (expectedLen !== undefined && !Object.is(arr.length, expectedLen)) {
      return { ok: false, value: undefined };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, value: undefined };
  }
}

function isExoticBuiltinSafe(value) {
  try {
    if (DOM_EXCEPTION_PROTO !== undefined && value === DOM_EXCEPTION_PROTO) return true;
    if (
      nodeTypes.isNativeError(value) ||
      nodeTypes.isDate(value) ||
      nodeTypes.isRegExp(value) ||
      nodeTypes.isMap(value) ||
      nodeTypes.isSet(value) ||
      nodeTypes.isWeakMap(value) ||
      nodeTypes.isWeakSet(value) ||
      nodeTypes.isBoxedPrimitive(value) ||
      nodeTypes.isArrayBufferView(value) ||
      nodeTypes.isAnyArrayBuffer(value) ||
      nodeTypes.isArgumentsObject(value) ||
      nodeTypes.isGeneratorObject(value) ||
      nodeTypes.isMapIterator(value) ||
      nodeTypes.isSetIterator(value) ||
      nodeTypes.isModuleNamespaceObject(value)
    ) {
      return true;
    }
    if (nodeTypes.isPromise(value)) {
      try { REFLECT_APPLY(PROMISE_THEN, value, [NOOP, NOOP]); } catch {}
      return true;
    }
    if (Symbol.toStringTag in value) return true;
    if (REFLECT_APPLY(OBJ_TO_STRING, value, []) !== '[object Object]') return true;
    for (const [fn, args] of EXTRA_PROBES) {
      if (!fn) continue;
      try {
        REFLECT_APPLY(fn, value, args);
        return true;
      } catch {
        // value does not carry this built-in slot
      }
    }
    for (const sym of DOM_EXCEPTION_BRAND_SYMBOLS) {
      if (REFLECT_APPLY(OBJ_HAS_OWN, value, [sym])) return true;
    }
    return false;
  } catch {
    return true;
  }
}

export function isPlainObjectSafe(value) {
  if (value === null || typeof value !== 'object') return false;
  if (safeIsArray(value)) return false;
  if (isExoticBuiltinSafe(value)) return false;
  const protoRes = safeGetProto(value);
  if (!protoRes.ok) return false;
  if (protoRes.proto !== Object.prototype && protoRes.proto !== null) return false;
  const own = safeOwnKeys(value);
  if (!own.ok) return false;
  for (const k of own.keys) {
    if (typeof k === 'string' && FORBIDDEN_KEYS.has(k)) return false;
  }
  return true;
}

export function safeFiniteNumber(value) {
  try {
    if (typeof value !== 'number') return { ok: false, reason: 'not-a-number' };
    if (Object.is(value, -0)) return { ok: false, reason: 'negative-zero-rejected' };
    if (!Number.isFinite(value)) return { ok: false, reason: 'non-finite-number' };
    return { ok: true, value };
  } catch {
    return { ok: false, reason: 'number-read-error' };
  }
}

export function safeNonNegInt(value) {
  const num = safeFiniteNumber(value);
  if (!num.ok) return num;
  if (!Number.isInteger(num.value) || num.value < 0) return { ok: false, reason: 'not-non-negative-integer' };
  return num;
}

export function safeNonEmptyString(value) {
  try {
    if (typeof value !== 'string') return { ok: false, reason: 'not-a-string' };
    const trimmed = value.trim();
    if (trimmed.length === 0) return { ok: false, reason: 'empty-string' };
    return { ok: true, value: trimmed };
  } catch {
    return { ok: false, reason: 'string-read-error' };
  }
}

export function safeString(value) {
  try {
    if (typeof value !== 'string') return { ok: false, reason: 'not-a-string' };
    return { ok: true, value: value.trim() };
  } catch {
    return { ok: false, reason: 'string-read-error' };
  }
}

export function safeBoolean(value) {
  try {
    if (typeof value !== 'boolean') return { ok: false, reason: 'not-a-boolean' };
    return { ok: true, value };
  } catch {
    return { ok: false, reason: 'boolean-read-error' };
  }
}
