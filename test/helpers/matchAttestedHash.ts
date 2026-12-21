import { sha256Hex } from '../../src/utils/sha256Hex';

export function matchAttestedHash(params: {
  raw: string | undefined | null;
  attestationData: string | Record<string, unknown>;
  keyName: string;
}): boolean {
  if (!params.raw) return false;
  let data: Record<string, unknown>;
  try {
    data = typeof params.attestationData === 'string'
      ? JSON.parse(params.attestationData)
      : params.attestationData;
  } catch {
    return false;
  }
  const attested = String(data?.[params.keyName] ?? '').replace(/^0x/i, '').toLowerCase();
  return Boolean(attested) && sha256Hex(params.raw).toLowerCase() === attested;
}
