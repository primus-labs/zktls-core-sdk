import { assemblyParams } from '../src/assembly_params';
import { AlgorithmUrls } from '../src/classes/AlgorithmUrls';
import type { AttConditionExpansion, SignedAttRequest } from '../src/index.d';

const algorithmUrls = new AlgorithmUrls();
algorithmUrls.primusMpcUrl = 'wss://example.com/mpc';
algorithmUrls.primusProxyUrl = 'wss://example.com/proxy';
algorithmUrls.proxyUrl = 'wss://example.com/algoproxy';

const baseSignedAttRequest = {
  appSignature: '0xsig',
  attRequest: {
    appId: 'app-id',
    userAddress: '0x0000000000000000000000000000000000000000',
    timestamp: 1,
    requestid: 'request-id',
    request: {
      url: 'https://example.com/api',
      method: 'GET',
      header: {},
      body: '',
    },
    responseResolves: [
      {
        keyName: 'address',
        parsePath: '$.address',
      },
    ],
  },
} satisfies SignedAttRequest;

const options = {
  proveLargeData: false,
  offlineTimeout: 60000,
};

describe('assemblyParams attConditions', () => {
  it('maps STRCASEEQ and STRCASENEQ to FIELD_RANGE conditions', () => {
    const signedAttRequest: SignedAttRequest = {
      ...baseSignedAttRequest,
      attRequest: {
        ...baseSignedAttRequest.attRequest,
        responseResolves: [
          { keyName: 'address', parsePath: '$.address' },
          { keyName: 'name', parsePath: '$.name' },
        ],
        attConditions: [
          [
            { field: 'address', op: 'STRCASEEQ', value: '0xabc' },
            { field: 'name', op: 'STRCASENEQ', value: 'alice' },
          ],
        ],
      },
    };

    const params = assemblyParams(signedAttRequest, algorithmUrls, options);

    expect(params.responses[0].conditions.subconditions).toEqual([
      {
        field: '$.address',
        reveal_id: 'address',
        op: 'STRCASEEQ',
        type: 'FIELD_RANGE',
        value: '0xabc',
      },
      {
        field: '$.name',
        reveal_id: 'name',
        op: 'STRCASENEQ',
        type: 'FIELD_RANGE',
        value: 'alice',
      },
    ]);
  });

  it('passes MATCH_ONE expansion conditions as algorithm subconditions', () => {
    const matchOneCondition: AttConditionExpansion = {
      type: 'CONDITION_EXPANSION',
      op: 'MATCH_ONE',
      key: 'rows',
      field: '$.data.rows[*]+',
      value: [
        {
          type: 'FIELD_RANGE',
          op: 'STRCASEEQ',
          field: '+.address',
          value: '0xabc',
        },
      ],
    };
    const signedAttRequest: SignedAttRequest = {
      ...baseSignedAttRequest,
      attRequest: {
        ...baseSignedAttRequest.attRequest,
        responseResolves: [
          {
            keyName: 'rows',
            parsePath: '$.data.rows',
          },
        ],
        attConditions: [[matchOneCondition]],
      },
    };

    const params = assemblyParams(signedAttRequest, algorithmUrls, options);

    expect(params.responses[0].conditions.subconditions).toEqual([
      {
        type: 'CONDITION_EXPANSION',
        op: 'MATCH_ONE',
        field: '$.data.rows[*]+',
        subconditions: matchOneCondition.value,
      },
    ]);
  });

  it('applies every condition when several target the same field', () => {
    const signedAttRequest: SignedAttRequest = {
      ...baseSignedAttRequest,
      attRequest: {
        ...baseSignedAttRequest.attRequest,
        responseResolves: [{ keyName: 'balance', parsePath: '$.balance' }],
        attConditions: [
          [
            { field: 'balance', op: '>', value: '10' },
            { field: 'balance', op: '<', value: '20' },
          ],
        ],
      },
    };

    const params = assemblyParams(signedAttRequest, algorithmUrls, options);

    expect(params.responses[0].conditions.subconditions).toEqual([
      {
        field: '$.balance',
        reveal_id: 'balance',
        op: '>',
        type: 'FIELD_RANGE',
        value: '10',
      },
      {
        field: '$.balance',
        reveal_id: 'balance',
        op: '<',
        type: 'FIELD_RANGE',
        value: '20',
      },
    ]);
  });

  it('throws instead of silently dropping a condition on an unknown field', () => {
    const signedAttRequest: SignedAttRequest = {
      ...baseSignedAttRequest,
      attRequest: {
        ...baseSignedAttRequest.attRequest,
        responseResolves: [{ keyName: 'balance', parsePath: '$.balance' }],
        attConditions: [[{ field: 'balnce', op: '>', value: '10' }]],
      },
    };

    expect(() => assemblyParams(signedAttRequest, algorithmUrls, options)).toThrow(
      'attConditions[0] references unknown field "balnce"'
    );
  });

  // A malformed condition must be rejected with 00005, never turned into
  // a raw FIELD_REVEAL of the field it was meant to guard.
  const withConditions = (attConditions: unknown): SignedAttRequest => ({
    ...baseSignedAttRequest,
    attRequest: {
      ...baseSignedAttRequest.attRequest,
      responseResolves: [{ keyName: 'balance', parsePath: '$.balance' }],
      attConditions,
    },
  } as SignedAttRequest);

  it.each([
    ['empty op', [[{ field: 'balance', op: '', value: '10' }]]],
    ['missing op', [[{ field: 'balance', value: '10' }]]],
    ['null op', [[{ field: 'balance', op: null, value: '10' }]]],
    ['typo op', [[{ field: 'balance', op: '>>', value: '10' }]]],
    ['lowercase op', [[{ field: 'balance', op: 'streq', value: '10' }]]],
    ['op with whitespace', [[{ field: 'balance', op: ' >', value: '10' }]]],
    ['comparison without value', [[{ field: 'balance', op: '>' }]]],
    ['comparison with null value', [[{ field: 'balance', op: '>', value: null }]]],
    ['comparison with object value', [[{ field: 'balance', op: '>', value: {} }]]],
    ['null condition', [[null]]],
    ['string condition', [['balance']]],
    ['condition without field', [[{ op: '>', value: '10' }]]],
    ['flat instead of nested groups', [{ field: 'balance', op: '>', value: '10' }]],
    ['non-array group', ['balance']],
    ['extra condition group', [
      [{ field: 'balance', op: '>', value: '10' }],
      [{ field: 'balance', op: '<', value: '20' }],
    ]],
    ['MATCH_ONE without subconditions', [[
      { type: 'CONDITION_EXPANSION', op: 'MATCH_ONE', key: 'balance', field: '$.balance[*]+', value: [] },
    ]]],
    ['MATCH_ONE subcondition with empty op', [[
      {
        type: 'CONDITION_EXPANSION', op: 'MATCH_ONE', key: 'balance', field: '$.balance[*]+',
        value: [{ type: 'FIELD_RANGE', op: '', field: '+.x', value: '1' }],
      },
    ]]],
  ])('rejects %s instead of revealing the raw field', (_name, attConditions) => {
    let error: any;
    try {
      assemblyParams(withConditions(attConditions), algorithmUrls, options);
    } catch (e) {
      error = e;
    }
    expect(error).toBeDefined();
    expect(error.code).toBe('00005');
  });

  it('rejects a Symbol field with 00005, not a TypeError', () => {
    let error: any;
    try {
      assemblyParams(withConditions([[{ field: Symbol('x'), op: '>', value: '1' }]]), algorithmUrls, options);
    } catch (e) {
      error = e;
    }
    expect(error.code).toBe('00005');
  });

  it('still allows an explicit reveal and a value-less hash condition', () => {
    const reveal = assemblyParams(
      withConditions([[{ field: 'balance', op: 'REVEAL_STRING' }]]), algorithmUrls, options);
    expect(reveal.responses[0].conditions.subconditions[0].op).toBe('REVEAL_STRING');

    const hash = assemblyParams(
      withConditions([[{ field: 'balance', op: 'SHA256_EX' }]]), algorithmUrls, options);
    expect(hash.responses[0].conditions.subconditions[0].op).toBe('REVEAL_HEX_STRING');
  });

  it('normalizes a numeric comparison value to a string', () => {
    const params = assemblyParams(
      withConditions([[{ field: 'balance', op: '>', value: 10 }]]), algorithmUrls, options);
    expect(params.responses[0].conditions.subconditions[0].value).toBe('10');
  });

  it('treats null attConditions as no conditions', () => {
    const params = assemblyParams(withConditions(null), algorithmUrls, options);
    expect(params.responses[0].conditions.subconditions[0].op).toBe('REVEAL_STRING');
  });
});
