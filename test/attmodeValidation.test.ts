import { PrimusCoreTLS } from '../src/index';
// _validateAttestationParams is private; exercise via bracket access.
const sdk: any = new (PrimusCoreTLS as any)();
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
