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
});

describe('condition operator and group validation', () => {
  const valid = { field: 'balance', op: '>', value: '10' };
  const makeSignedRequest = (attConditions?: unknown): SignedAttRequest => ({
    ...baseSignedAttRequest,
    attRequest: {
      ...baseSignedAttRequest.attRequest,
      responseResolves: [{ keyName: 'balance', parsePath: '$.balance' }],
      attConditions,
    },
  } as SignedAttRequest);

  it.each([
    ['empty operator', [[valid, { field: 'balance', op: '', value: '20' }]]],
    ['whitespace operator', [[valid, { field: 'balance', op: '   ', value: '20' }]]],
    ['missing operator', [[valid, { field: 'balance', value: '20' }]]],
    ['null operator', [[valid, { field: 'balance', op: null, value: '20' }]]],
    ['numeric operator', [[valid, { field: 'balance', op: 17, value: '20' }]]],
    ['null condition', [[valid, null]]],
    ['array condition', [[valid, []]]],
    ['non-array response group', [{ field: 'balance', op: '>', value: '10' }]],
    ['null response group', [null]],
  ])('rejects malformed signed conditions: %s', (_name, conditions) => {
    try {
      assemblyParams(makeSignedRequest(conditions), algorithmUrls, options);
      throw new Error('expected invalid condition to be rejected');
    } catch (error) {
      expect(error).toMatchObject({ code: '00005' });
    }
  });

  it.each([
    ['<', 'FIELD_RANGE'],
    ['REVEAL_STRING', 'FIELD_REVEAL'],
    ['CUSTOM_EXPLICIT_OPERATOR', 'FIELD_REVEAL'],
    ['SHA256', 'FIELD_VALUE'],
  ])('keeps explicit operator %s', (op, type) => {
    const params = assemblyParams(
      makeSignedRequest([[valid, { field: 'balance', op, value: '20' }]]),
      algorithmUrls,
      options
    );
    expect(params.responses[0].conditions.subconditions).toEqual([
      { field: '$.balance', reveal_id: 'balance', op: '>', type: 'FIELD_RANGE', value: '10' },
      { field: '$.balance', reveal_id: 'balance', op, type, value: '20' },
    ]);
  });

  it.each([
    ['absent conditions', undefined],
    ['empty conditions', []],
    ['empty response group', [[]]],
  ])('keeps default reveal for %s', (_name, conditions) => {
    const params = assemblyParams(makeSignedRequest(conditions), algorithmUrls, options);
    expect(params.responses[0].conditions.subconditions).toEqual([
      { field: '$.balance', reveal_id: 'balance', op: 'REVEAL_STRING', type: 'FIELD_REVEAL', value: '' },
    ]);
  });
});
