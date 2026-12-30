// A canonical array index: "0", or digits without a leading zero.
// Noncanonical forms ("01", "+1", "-0", " 1", "1.0") are object keys at
// best, never array elements: ["x", "y"]["01"] is undefined in JS, so raw
// extraction must not resolve them to an element either.
const CANONICAL_INDEX = /^(0|[1-9]\d*)$/;

function jsonPathSegments(path: string): Array<string | number> | undefined {
  if (typeof path !== 'string') return undefined;
  if (path === '$') return [];
  if (!path.startsWith('$.')) return undefined;
  // Tokenize the whole path and require full consumption. The previous
  // match()-based split silently reinterpreted malformed paths, e.g.
  // "$.a[1.0]" became segments a/1/0 and "$.a..b" became a/b, so a typo'd
  // path could extract a different field than the one named.
  const segments: Array<string | number> = [];
  let rest = path.slice(1); // starts with '.'
  while (rest.length > 0) {
    // ".name" (name may be a numeric object key, e.g. $.c.01) or the
    // legacy ".[0]" form for a root array.
    const dot = rest.match(/^\.([^.[\]]+)/);
    if (dot) {
      segments.push(dot[1]);
      rest = rest.slice(dot[0].length);
      continue;
    }
    const bracket = rest.match(/^\.?\[(\d+)\]/);
    if (bracket) {
      // Reject noncanonical indexes ("[01]") and indexes too large to
      // represent exactly, which would otherwise alias another key.
      if (!CANONICAL_INDEX.test(bracket[1])) return undefined;
      const index = Number(bracket[1]);
      if (!Number.isSafeInteger(index)) return undefined;
      segments.push(index);
      rest = rest.slice(bracket[0].length);
      continue;
    }
    return undefined;
  }
  return segments.length > 0 ? segments : undefined;
}

export function getJsonPathValue(value: unknown, path: string): unknown {
  const segments = jsonPathSegments(path);
  if (!segments) return undefined;
  return segments.reduce<unknown>((current, segment) => {
    if (Array.isArray(current)) {
      // Only a canonical index addresses an element; "length", "01" etc.
      // must not leak JS array properties the raw extractor cannot see.
      if (typeof segment === 'number') return current[segment];
      return CANONICAL_INDEX.test(segment) ? current[Number(segment)] : undefined;
    }
    if (current !== null && typeof current === 'object') {
      const key = String(segment);
      // Own properties only: "$.a.toString" is not a JSON field.
      return Object.prototype.hasOwnProperty.call(current, key)
        ? (current as Record<string, unknown>)[key]
        : undefined;
    }
    // Strings/numbers/booleans/null have no JSON fields to traverse into;
    // "$.a.0" on {"a": "xy"} must agree with raw extraction (undefined),
    // not return "x" via JS string indexing.
    return undefined;
  }, value);
}

export function getRawJsonPathValue(source: string, path: string): string | undefined {
  if (typeof source !== 'string') return undefined;
  // Malformed JSON has no raw value to extract: the parsed path returns ''
  // for it, so raw extraction must agree — return undefined instead of
  // throwing on a bad key escape or slicing a value out of truncated /
  // trailing-garbage source. The parse is validation only; the returned
  // bytes still come from the raw source.
  try {
    JSON.parse(source);
  } catch {
    return undefined;
  }
  const segments = jsonPathSegments(path);
  if (!segments) return undefined;
  if (segments.length === 0) return source;

  // JSON whitespace only (space, tab, LF, CR); \s would also skip e.g.
  // NBSP/form-feed, which cannot appear between tokens in valid JSON.
  const isWhitespace = (char: string | undefined) =>
    char === ' ' || char === '\t' || char === '\n' || char === '\r';
  const skipWhitespace = (offset: number) => {
    while (isWhitespace(source[offset])) offset++;
    return offset;
  };
  const scanString = (offset: number) => {
    offset++;
    while (offset < source.length) {
      if (source[offset] === '\\') offset += 2;
      else if (source[offset++] === '"') break;
    }
    return offset;
  };
  const scanValue = (offset: number): number => {
    offset = skipWhitespace(offset);
    if (source[offset] === '"') return scanString(offset);
    if (source[offset] !== '{' && source[offset] !== '[') {
      const valueStart = offset;
      while (offset < source.length && !',}]'.includes(source[offset])) offset++;
      // Trailing whitespace before ',' / '}' / ']' is not part of the value;
      // including it would change the extracted bytes (and their hash).
      while (offset > valueStart && isWhitespace(source[offset - 1])) offset--;
      return offset;
    }
    const stack: string[] = [];
    for (; offset < source.length; offset++) {
      if (source[offset] === '"') offset = scanString(offset) - 1;
      else if (source[offset] === '{') stack.push('}');
      else if (source[offset] === '[') stack.push(']');
      else if (source[offset] === stack[stack.length - 1] && stack.pop() && stack.length === 0) return offset + 1;
    }
    return source.length;
  };

  let start = skipWhitespace(0);
  for (const [position, segment] of segments.entries()) {
    start = skipWhitespace(start);
    if (source[start] === '{') {
      let cursor = start + 1;
      let found: { start: number; end: number } | undefined;
      while (cursor < source.length && source[cursor] !== '}') {
        cursor = skipWhitespace(cursor);
        if (source[cursor] === ',') cursor = skipWhitespace(cursor + 1);
        if (source[cursor] !== '"') break;
        const keyEnd = scanString(cursor);
        const key = JSON.parse(source.slice(cursor, keyEnd));
        cursor = skipWhitespace(keyEnd);
        if (source[cursor++] !== ':') break;
        const valueStart = skipWhitespace(cursor);
        const valueEnd = scanValue(valueStart);
        // Match getJsonPathValue: a numeric segment also addresses an
        // object key, e.g. $.c[0] on {"c":{"0":"zero"}}. A dot segment
        // keeps its exact spelling, so $.c.01 addresses key "01".
        if (key === String(segment)) found = { start: valueStart, end: valueEnd };
        cursor = valueEnd;
      }
      if (!found) return undefined;
      start = found.start;
      if (position === segments.length - 1) return source.slice(found.start, found.end);
    } else if (
      source[start] === '[' &&
      (typeof segment === 'number' || CANONICAL_INDEX.test(segment))
    ) {
      // Match getJsonPathValue: a canonical numeric dot segment also
      // addresses an array element, e.g. $.d.0 on {"d":["x"]}. A
      // noncanonical one ($.d.01) must not: ["x","y"]["01"] is undefined.
      const index = Number(segment);
      let cursor = start + 1;
      for (let i = 0; i <= index; i++) {
        cursor = skipWhitespace(cursor);
        if (cursor >= source.length || source[cursor] === ']') return undefined;
        const valueStart = cursor;
        const valueEnd = scanValue(valueStart);
        if (i === index) {
          if (position === segments.length - 1) return source.slice(valueStart, valueEnd);
          start = valueStart;
          break;
        }
        cursor = skipWhitespace(valueEnd);
        if (source[cursor] === ',') cursor++;
      }
    } else {
      return undefined;
    }
  }
  return undefined;
}
