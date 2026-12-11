import { Address, hash, xdr } from "@stellar/stellar-sdk";

export const P256_N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
export const P256_HALF_N = 0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8n;

export interface AuthDigestV08Input {
  account: string;
  contextRuleIds: number[];
  signaturePayload: Uint8Array;
}

/**
 * Computes OpenZeppelin stellar-accounts v0.8.0 AuthDigestPreimage SHA-256 digest.
 * Map keys are strictly ordered alphabetically: account, context_rule_ids, signature_payload.
 */
export function computeAuthDigestV08(input: AuthDigestV08Input): Uint8Array {
  if (input.signaturePayload.length !== 32) {
    throw new Error("signaturePayload must be 32 bytes");
  }
  const preimageMap = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("account"),
      val: Address.fromString(input.account).toScVal(),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("context_rule_ids"),
      val: xdr.ScVal.scvVec(input.contextRuleIds.map((id) => xdr.ScVal.scvU32(id))),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signature_payload"),
      val: xdr.ScVal.scvBytes(input.signaturePayload),
    }),
  ]);
  return new Uint8Array(hash(preimageMap.toXDR()));
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let out = 0n;
  for (const b of bytes) {
    out = (out << 8n) | BigInt(b);
  }
  return out;
}

function bigIntTo32Bytes(val: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let cur = val;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(cur & 0xffn);
    cur >>= 8n;
  }
  return out;
}

function normalize32Integer(slice: Uint8Array): Uint8Array {
  let start = 0;
  while (start < slice.length && slice[start] === 0) {
    start++;
  }
  const trimmed = slice.subarray(start);
  if (trimmed.length > 32) {
    throw new Error("ECDSA integer exceeds 32 bytes");
  }
  const out = new Uint8Array(32);
  out.set(trimmed, 32 - trimmed.length);
  return out;
}

/**
 * Parses an ASN.1 DER-encoded ECDSA signature into a canonical 64-byte Low-S secp256r1 signature
 * required by Soroban's `secp256r1_verify`.
 */
export function derToCompactLowS(der: Uint8Array): Uint8Array {
  if (der.length < 8 || der[0] !== 0x30) {
    throw new Error("Invalid DER sequence header");
  }
  let offset = 2;
  if ((der[1]! & 0x80) !== 0) {
    offset = 2 + (der[1]! & 0x7f);
  }
  if (der[offset] !== 0x02) {
    throw new Error("Expected DER INTEGER for r");
  }
  const rLen = der[offset + 1]!;
  const rStart = offset + 2;
  const rBytes = normalize32Integer(der.subarray(rStart, rStart + rLen));

  const sTagIdx = rStart + rLen;
  if (der[sTagIdx] !== 0x02) {
    throw new Error("Expected DER INTEGER for s");
  }
  const sLen = der[sTagIdx + 1]!;
  const sStart = sTagIdx + 2;
  let sBig = bytesToBigInt(normalize32Integer(der.subarray(sStart, sStart + sLen)));

  if (sBig <= 0n || sBig >= P256_N) {
    throw new Error("Invalid ECDSA s scalar");
  }
  if (sBig > P256_HALF_N) {
    sBig = P256_N - sBig;
  }
  const sBytes = bigIntTo32Bytes(sBig);

  const compact = new Uint8Array(64);
  compact.set(rBytes, 0);
  compact.set(sBytes, 32);
  return compact;
}

export interface WebAuthnSigDataInput {
  signature64: Uint8Array;
  authenticatorData: Uint8Array;
  clientData: Uint8Array;
}

/**
 * Packs verified v0.8.0 `WebAuthnSigData` into Soroban ScVal Map
 * (keys sorted alphabetically: authenticator_data, client_data, signature).
 */
export function packWebAuthnSigData(input: WebAuthnSigDataInput): xdr.ScVal {
  if (input.signature64.length !== 64) {
    throw new Error("WebAuthn signature must be 64 bytes");
  }
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("authenticator_data"),
      val: xdr.ScVal.scvBytes(input.authenticatorData),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("client_data"),
      val: xdr.ScVal.scvBytes(input.clientData),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("signature"),
      val: xdr.ScVal.scvBytes(input.signature64),
    }),
  ]);
}

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function fromBase64Url(b64url: string): Uint8Array {
  const padded = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
