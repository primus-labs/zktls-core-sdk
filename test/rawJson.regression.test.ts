import { getJsonPathValue, getRawJsonPathValue } from '../src/utils/rawJson';
import { createHash } from 'crypto';

describe('Raw JSONPath regression', () => {
  const cases: Array<[string, string, string | undefined]> = [
    ['{"data":{"data":123}}', '$.data.data', '123'],
    ['{"a":{"b":{"a":42}}}', '$.a.b.a', '42'],
    ['[[42]]', '$.[0][0]', '42'],
    ['{"a":[[42]]}', '$.a[0][0]', '42'],
    ['{"a":{"b":123}}', '$.a.b', '123'],
    ['{"a":[10]}', '$.a[5]', undefined],
    ['{"a":[]}', '$.a[0]', undefined],
    ['{"a":[10,20]}', '$.a[1]', '20'],
    ['{"a":{"a":{"a":42}}}', '$.a.a.a', '42'],
    ['{"a":{"b":"hello"}}', '$.a.b', '"hello"'],
    ['{"a":null}', '$.a', 'null'],
    ['{"a":false}', '$.a', 'false'],
    // Whitespace before ',' / '}' / ']' must not leak into the raw value,
    // otherwise the extracted bytes (and their hash) differ from the source.
    ['{"a": 1 , "b": 2}', '$.a', '1'],
    ['{"a": true }', '$.a', 'true'],
    ['{"a": null\t}', '$.a', 'null'],
    ['{"b": [10 , 20]}', '$.b[0]', '10'],
    ['{"b": [10, 20 ]}', '$.b[1]', '20'],
    ['{"a": {"b": 42 }}', '$.a.b', '42'],
    // Raw extraction must agree with getJsonPathValue for numeric segments.
    ['{"c": {"0": "zero"}}', '$.c[0]', '"zero"'],
    ['{"d": ["x", "y"]}', '$.d.0', '"x"'],
    ['{"d": ["x", "y"]}', '$.d.5', undefined],
    // Noncanonical indexes must not resolve to an array element:
    // ["x", "y"]["01"] is undefined, so raw extraction must agree.
    ['{"d": ["x", "y"]}', '$.d.01', undefined],
    ['{"d": ["x", "y"]}', '$.d.00', undefined],
    ['{"d": ["x", "y"]}', '$.d[01]', undefined],
    ['{"d": ["x", "y"]}', '$.d[1.0]', undefined],
    ['{"d": [["a"], ["b", "c"]]}', '$.d[1.0]', undefined],
    ['{"d": ["x", "y"]}', '$.d[-0]', undefined],
    ['{"d": ["x", "y"]}', '$.d.-0', undefined],
    ['{"d": ["x", "y"]}', '$.d[+1]', undefined],
    ['{"d": ["x", "y"]}', '$.d.+1', undefined],
    ['{"d": ["x", "y"]}', '$.d[ 1 ]', undefined],
    ['{"d": ["x", "y"]}', '$.d. 1', undefined],
    ['{"d": ["x", "y"]}', '$.d.1e0', undefined],
    // ...but a noncanonical dot segment is still an exact object key.
    ['{"c": {"01": "a", "1": "b"}}', '$.c.01', '"a"'],
    ['{"c": {"01": "a", "1": "b"}}', '$.c[1]', '"b"'],
    ['{"c": {"-1": "neg"}}', '$.c.-1', '"neg"'],
    // Malformed paths are rejected, not silently reinterpreted.
    ['{"a": {"b": 2}}', '$.a..b', undefined],
    ['{"a": 1}', '$.a.', undefined],
    ['{"a": [10, 20]}', '$.a[]', undefined],
    ['{"a": [{"x": 1}]}', '$.a[0]x', undefined],
    ['{"a": 1}', '$.', undefined],
    ['[10, 20]', '$[1]', undefined],
    // Duplicate keys: last wins, matching JSON.parse.
    ['{"a": 1, "a": 2}', '$.a', '2'],
    // Escaped key spelling still matches the decoded segment.
    ['{"\\u0041": 1}', '$.A', '1'],
    // JS-only properties are not JSON fields.
    ['{"d": ["x"]}', '$.d.length', undefined],
    ['{"a": "xy"}', '$.a.0', undefined],
    ['{"a": {}}', '$.a.toString', undefined]
  ];

  const hash = (value: string) =>
    createHash('sha256').update(value).digest('hex');

  test.each(cases)('%s at %s', (source, path, expected) => {
    const actual = getRawJsonPathValue(source, path);
    expect(actual).toBe(expected);

    if (expected !== undefined) {
      expect(hash(actual!)).toBe(hash(expected));
    }
  });

  // getPlainResponse(raw) and getPlainResponse() must not disagree about
  // whether a path exists or which value it names.
  test.each(cases)('raw agrees with parsed for %s at %s', (source, path) => {
    const raw = getRawJsonPathValue(source, path);
    const parsed = getJsonPathValue(JSON.parse(source), path);
    if (raw === undefined) {
      expect(parsed).toBeUndefined();
    } else {
      expect(JSON.parse(raw)).toEqual(parsed);
    }
  });

  // Malformed sources: the parsed path returns '' (JSON.parse throws), so
  // raw extraction must return undefined too — never throw, never extract
  // a value from JSON that does not parse.
  test.each([
    ['{"\\x":1}', '$.a'],
    ['{"a":1', '$.a'],
    ['{"a":[1,2}', '$.a'],
    ['{"a":"unterminated}', '$.a'],
    ['{"a":1}trailing', '$.a'],
    ['{"a":01}', '$.a'],
    ['{"a":1,}', '$.a'],
    ['not json', '$.a'],
    ['{"a":1', '$'],
  ])('malformed source %s at %s returns undefined', (source, path) => {
    expect(() => getRawJsonPathValue(source, path)).not.toThrow();
    expect(getRawJsonPathValue(source, path)).toBeUndefined();
  });

  it('returns undefined instead of throwing on non-string inputs', () => {
    expect(getRawJsonPathValue(null as any, '$.a')).toBeUndefined();
    expect(getRawJsonPathValue(undefined as any, '$.a')).toBeUndefined();
    expect(getRawJsonPathValue('{"a": 1}', null as any)).toBeUndefined();
    expect(getRawJsonPathValue('{"a": 1}', 123 as any)).toBeUndefined();
    expect(getJsonPathValue({ a: 1 }, null as any)).toBeUndefined();
  });
});
