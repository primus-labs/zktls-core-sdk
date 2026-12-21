import { PrimusCoreTLS } from '../src/index';
import { matchAttestedHash } from './helpers/matchAttestedHash';

describe('getAllJsonResponse integration', () => {
  let zkTLS: PrimusCoreTLS;
  beforeAll(async () => {
    if (!process.env.ZKTLS_APP_ID || !process.env.ZKTLS_APP_SECRET) return;
    zkTLS = new PrimusCoreTLS();
    await zkTLS.init(process.env.ZKTLS_APP_ID, process.env.ZKTLS_APP_SECRET);
  });
  const skip = () => !process.env.ZKTLS_APP_ID || !process.env.ZKTLS_APP_SECRET;

  it('json: ESPN scoreboard SHA256_EX', async () => {
    if (skip()) return;
    const request = [
      {
        url: 'https://site.api.espn.com/apis/site/v2/sports/tennis/atp/scoreboard?dates=20261210',
        method: 'GET',
      }
    ];
    const keyName = 'scoreboard';
    const parsePath = '$.events';
    const responseResolves = [[{ keyName, parseType: 'json', parsePath }]];
    const generateRequestParamsOptions = {
      allJsonResponseFlag: 'true' as const,
      attConditions: [
        [
          { field: 'scoreboard', op: 'SHA256_EX' }
        ]
      ],
    };

    const attRequest = zkTLS.generateRequestParams(
      request,
      responseResolves,
      generateRequestParamsOptions
    );

    const attestation = await zkTLS.startAttestation(attRequest, 10 * 60 * 1000);
    // const allJsonResponse = zkTLS.getAllJsonResponse(attRequest.requestid!);
    // const plainResponse = zkTLS.getPlainResponse(attRequest.requestid!, 0, parsePath);
    // console.log('allJsonResponse:', allJsonResponse);
    // console.log('plainResponse:', plainResponse);

    expect(Array.isArray(zkTLS.getAllJsonResponse(attRequest.requestid!))).toBe(true);
    expect(zkTLS.getPlainResponse(attRequest.requestid!, 0, parsePath)).toBeTruthy();
    expect(matchAttestedHash({
      raw: zkTLS.getPlainResponse(attRequest.requestid!, 0, parsePath, { raw: true }),
      attestationData: attestation.data,
      keyName,
    })).toBe(true);
    
  }, 10 * 60 * 1000);

  it('html: federalreserve SHA256_EX', async () => {
    if (skip()) return;
    const request = [{
      url: 'https://www.federalreserve.gov/monetarypolicy/openmarket.htm',
      method: 'GET',
    }];
    const yearKeyName = 'year';
    const dataKeyName = 'data';
    const yearXPath = '//*[@id="content"]/div[2]/div/h4[2]';
    const dataXPath = '/html/body/div[4]/div[2]/div[1]/div[1]/table/tbody';
    const responseResolves = [[
      { keyName: yearKeyName, parseType: 'html', parsePath: yearXPath },
      { keyName: dataKeyName, parseType: 'html', parsePath: dataXPath },
    ]];
    const generateRequestParamsOptions = {
      allJsonResponseFlag: 'true' as const,
      attConditions: [[
        { field: 'year', op: 'SHA256_EX' },
        { field: 'data', op: 'SHA256_EX' },
      ]],
    };
    const requestIdAttRequest = zkTLS.generateRequestParams(
      request,
      responseResolves,
      generateRequestParamsOptions
    );
    const attestation = await zkTLS.startAttestation(requestIdAttRequest, 10 * 60 * 1000);
    const requestId = requestIdAttRequest.requestid!;

    expect(zkTLS.verifyAttestation(attestation)).toBe(true);
    expect(Array.isArray(zkTLS.getAllJsonResponse(requestId))).toBe(true);
    expect(matchAttestedHash({
      raw: zkTLS.getPlainResponse(requestId, 0, yearXPath, { raw: true }),
      attestationData: attestation.data,
      keyName: yearKeyName,
    })).toBe(true);
    expect(matchAttestedHash({
      raw: zkTLS.getPlainResponse(requestId, 0, dataXPath, { raw: true }),
      attestationData: attestation.data,
      keyName: dataKeyName,
    })).toBe(true);
  }, 10 * 60 * 1000);
});
