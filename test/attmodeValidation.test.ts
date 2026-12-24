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
    expect(() => sdk._validateAttestationParams({ ...base, attMode: { algorithmType: 'proxytls' }, sslCipher: 'ECDHE-ECDSA-AES128-GCM-SHA256' }, 1000)).not.toThrow();
  });

  // Malformed shapes must fail with the 00005 validation error, never a
  // TypeError from formatting the offending value into the message.
  it.each([
    ['attMode as string', { attMode: 'mpctls' }],
    ['attMode as number', { attMode: 1 }],
    ['attMode as array', { attMode: ['mpctls'] }],
    ['attMode empty object', { attMode: {} }],
    ['algorithmType null', { attMode: { algorithmType: null } }],
    ['algorithmType Symbol', { attMode: { algorithmType: Symbol('x') } }],
    ['algorithmType null-prototype object', { attMode: { algorithmType: Object.create(null) } }],
    ['algorithmType with throwing toString', { attMode: { algorithmType: { toString() { throw new Error('boom'); } } } }],
    ['algorithmType trailing space', { attMode: { algorithmType: 'mpctls ' } }],
    ['resultType Symbol', { attMode: { algorithmType: 'mpctls', resultType: Symbol('x') } }],
    ['resultType empty string', { attMode: { algorithmType: 'mpctls', resultType: '' } }],
    ['sslCipher Symbol', { sslCipher: Symbol('x') }],
    ['sslCipher null-prototype object', { sslCipher: Object.create(null) }],
    ['sslCipher empty string', { sslCipher: '' }],
    ['sslCipher number', { sslCipher: 128 }],
  ])('rejects %s with 00005, not a TypeError', (_name, extra) => {
    let error: any;
    try {
      sdk._validateAttestationParams({ ...base, ...extra }, 1000);
    } catch (e) {
      error = e;
    }
    expect(error).toBeDefined();
    expect(error.code).toBe('00005');
  });

  it('does not echo an unbounded invalid value into the error message', () => {
    let error: any;
    try {
      sdk._validateAttestationParams({ ...base, attMode: { algorithmType: 'x'.repeat(100000) } }, 1000);
    } catch (e) {
      error = e;
    }
    expect(error.code).toBe('00005');
    expect(error.message.length).toBeLessThan(200);
  });

  it('treats null attMode/resultType/sslCipher as absent, consistently', () => {
    expect(() => sdk._validateAttestationParams({ ...base, attMode: null, sslCipher: null }, 1000)).not.toThrow();
    expect(() => sdk._validateAttestationParams({ ...base, attMode: { algorithmType: 'mpctls', resultType: null } }, 1000)).not.toThrow();
  });
});
