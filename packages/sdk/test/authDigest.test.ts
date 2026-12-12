import assert from "node:assert/strict";
import test from "node:test";
import { Keypair } from "@stellar/stellar-sdk";
import {
  computeAuthDigestV08,
  derToCompactLowS,
  P256_HALF_N,
  packWebAuthnSigData,
} from "../src/auth.ts";

test("v0.8.0 AuthDigestPreimage produces deterministic 32-byte SHA-256 digest", () => {
  const account = Keypair.random().publicKey();
  const payload = new Uint8Array(32).fill(7);
  const d1 = computeAuthDigestV08({ account, contextRuleIds: [1, 2], signaturePayload: payload });
  const d2 = computeAuthDigestV08({ account, contextRuleIds: [1, 2], signaturePayload: payload });
  const d3 = computeAuthDigestV08({ account, contextRuleIds: [1, 3], signaturePayload: payload });

  assert.equal(d1.length, 32);
  assert.deepEqual(d1, d2);
  assert.notDeepEqual(d1, d3);
});

test("derToCompactLowS enforces canonical low-S secp256r1 normalization", () => {
  // Construct synthetic DER with high S (> P256_HALF_N)
  const r = new Uint8Array(32).fill(0x11);
  const highS = new Uint8Array(32).fill(0xff);
  highS[31] = 0x01; // > P256_HALF_N, < P256_N? Let's use 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632550
  const highSHex = "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632550";
  const highSBytes = Buffer.from(highSHex, "hex");

  const der = new Uint8Array([
    0x30,
    70,
    0x02,
    32,
    ...r,
    0x02,
    33,
    0x00,
    ...highSBytes,
  ]);

  const compact = derToCompactLowS(der);
  assert.equal(compact.length, 64);

  let sNorm = 0n;
  for (const b of compact.subarray(32)) {
    sNorm = (sNorm << 8n) | BigInt(b);
  }
  assert.ok(sNorm <= P256_HALF_N);
  assert.equal(sNorm, 1n); // P256_N - (P256_N - 1) == 1

  const scval = packWebAuthnSigData({
    signature64: compact,
    authenticatorData: new Uint8Array(37).fill(0x05),
    clientData: Buffer.from('{"type":"webauthn.get","challenge":"abc"}'),
  });
  assert.ok(scval.toXDR().length > 64);
});
