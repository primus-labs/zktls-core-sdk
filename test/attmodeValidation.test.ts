import { PrimusCoreTLS } from '../src/index';
// _validateAttestationParams is private; exercise via bracket access.
interface ValidationTestAccess {
  _validateAttestationParams(params: unknown, timeout: number): void;
  _checkAppQuote(): Promise<void>;
}
const sdk = new PrimusCoreTLS() as unknown as ValidationTestAccess;
const base = { appId: 'app', userAddress: '0x0000000000000000000000000000000000000001' };
describe('attMode validation', () => {
  it('rejects typo algorithmType instead of downgrading to proxytls', () => {
    expect(() => sdk._validateAttestationParams({ ...base, attMode: { algorithmType: 'MPCtls' } }, 1000)).toThrow(/algorithmType/);
  });
  it('rejects invalid resultType and sslCipher', () => {
    expect(() => sdk._validateAttestationParams({ ...base, attMode: { algorithmType: 'mpctls', resultType: 'raw' } }, 1000)).toThrow(/resultType/);
    expect(() => sdk._validateAttestationParams({ ...base, sslCipher: 'AES256' }, 1000)).toThrow(/sslCipher/);
  });
  it('accepts valid attMode', () => {
    expect(() => sdk._validateAttestationParams({ ...base, attMode: { algorithmType: 'mpctls', resultType: 'cipher' } }, 1000)).not.toThrow();
  });
});

const signedBase = {
  appId: 'app',
  userAddress: '0x0000000000000000000000000000000000000001',
  timestamp: 1,
  request: { url: 'https://example.invalid/api', method: 'GET' },
  responseResolves: [{ keyName: 'result', parsePath: '$.result' }],
};

describe('signed input validation', () => {
  test.each([
    { attMode: { algorithmType: { toString: null } } },
    { attMode: { algorithmType: 'mpctls', resultType: { toString: null } } },
    { sslCipher: { toString: null } },
  ])('rejects malformed JSON without coercion %#', async (extra) => {
    const client = new PrimusCoreTLS();
    const guard = jest.spyOn(client as unknown as ValidationTestAccess, '_checkAppQuote').mockRejectedValue(new Error('offline boundary'));
    await expect(client.startAttestation(JSON.stringify({
      attRequest: { ...signedBase, ...extra },
      appSignature: 'synthetic-offline-signature',
    }))).rejects.toMatchObject({ code: '00005' });
    expect(guard).not.toHaveBeenCalled();
  });

  test.each([
    {},
    { attMode: null },
    { attMode: { algorithmType: 'mpctls' } },
    { attMode: { algorithmType: 'proxytls', resultType: 'cipher' }, sslCipher: 'ECDHE-ECDSA-AES128-GCM-SHA256' },
  ])('preserves omitted, legacy null and valid enum behavior %#', async (extra) => {
    const client = new PrimusCoreTLS();
    const stop = new Error('offline boundary');
    const guard = jest.spyOn(client as unknown as ValidationTestAccess, '_checkAppQuote').mockRejectedValue(stop);
    await expect(client.startAttestation(JSON.stringify({
      attRequest: { ...signedBase, ...extra },
      appSignature: 'synthetic-offline-signature',
    }))).rejects.toBe(stop);
    expect(guard).toHaveBeenCalledTimes(1);
  });
});
