import { getRawJsonPathValue } from '../src/utils/rawJson';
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
    // Dot segments are literal string keys; a leading zero must not alias an index.
    ['{"d":["zero","one"]}', '$.d.01', undefined],
    ['{"d":["zero","one"]}', '$.d.00', undefined],
    ['{"d":["zero",{"ok":1}]}', '$.d.01.ok', undefined],
    // Numeric bracket notation is normalized by jsonPathSegments as before.
    ['{"d":["zero","one"]}', '$.d[01]', '"one"']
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
});
