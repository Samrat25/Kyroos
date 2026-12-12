import { derToCompactLowS, fromBase64Url, packWebAuthnSigData, toBase64Url } from "./auth.js";

export type PasskeyErrorCode =
  | "CANCELLED"
  | "UNSUPPORTED_ERROR"
  | "TIMEOUT"
  | "NO_CREDENTIAL"
  | "INVALID_INPUT"
  | "RPID_VALIDATION_ERROR";

export class PasskeyError extends Error {
  readonly code: PasskeyErrorCode;
  constructor(code: PasskeyErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface PasskeyAssertion {
  credentialId: string;
  authenticatorData: Uint8Array;
  clientData: Uint8Array;
  signature64: Uint8Array;
  packedScValXdr: Uint8Array;
}

export interface PasskeyRegistration {
  credentialId: string;
  rawId: Uint8Array;
  publicKey65: Uint8Array;
  keyData: Uint8Array;
}

/**
 * Extracts the 65-byte uncompressed secp256r1 public key (0x04 || X || Y)
 * from a DER SubjectPublicKeyInfo buffer returned by `getPublicKey()`.
 */
export function extractUncompressedP256FromSpki(spki: Uint8Array): Uint8Array {
  if (spki.length === 91 && spki[26] === 0x04) {
    return spki.slice(26);
  }
  const idx = spki.indexOf(0x04, Math.max(0, spki.length - 66));
  if (idx >= 0 && spki.length - idx === 65) {
    return spki.slice(idx);
  }
  throw new PasskeyError("INVALID_INPUT", "Unable to extract 65-byte P-256 public key from WebAuthn SPKI");
}

export function buildWebAuthnKeyData(publicKey65: Uint8Array, credentialId: string | Uint8Array): Uint8Array {
  if (publicKey65.length !== 65 || publicKey65[0] !== 0x04) {
    throw new PasskeyError("INVALID_INPUT", "Public key must be 65 uncompressed secp256r1 bytes");
  }
  const credBytes = typeof credentialId === "string" ? fromBase64Url(credentialId) : credentialId;
  const out = new Uint8Array(publicKey65.length + credBytes.length);
  out.set(publicKey65, 0);
  out.set(credBytes, publicKey65.length);
  return out;
}

export interface PasskeySignerAdapter {
  readonly kind: "browser-webauthn";
  isAvailable(): Promise<boolean>;
  authenticate(digest32: Uint8Array, rpId: string, credentialId?: string): Promise<PasskeyAssertion>;
}

export class BrowserWebAuthnAdapter implements PasskeySignerAdapter {
  readonly kind = "browser-webauthn" as const;

  async isAvailable(): Promise<boolean> {
    return typeof globalThis !== "undefined" && typeof globalThis.navigator?.credentials?.get === "function";
  }

  async register(appName: string, userName: string, rpId: string): Promise<PasskeyRegistration> {
    if (typeof globalThis === "undefined" || typeof globalThis.navigator?.credentials?.create !== "function") {
      throw new PasskeyError("UNSUPPORTED_ERROR", "WebAuthn registration is not supported in this browser");
    }
    const challenge = new Uint8Array(32);
    globalThis.crypto.getRandomValues(challenge);
    const userId = new Uint8Array(16);
    globalThis.crypto.getRandomValues(userId);

    try {
      const cred = (await globalThis.navigator.credentials.create({
        publicKey: {
          rp: { name: appName, id: rpId },
          user: {
            id: userId,
            name: userName,
            displayName: userName,
          },
          challenge,
          pubKeyCredParams: [{ type: "public-key", alg: -7 }],
          authenticatorSelection: {
            residentKey: "preferred",
            userVerification: "required",
          },
          timeout: 60_000,
          attestation: "none",
        },
      })) as PublicKeyCredential | null;

      if (!cred) {
        throw new PasskeyError("NO_CREDENTIAL", "No passkey credential created");
      }
      const resp = cred.response as AuthenticatorAttestationResponse;
      const spki = typeof resp.getPublicKey === "function" ? resp.getPublicKey() : null;
      if (!spki) {
        throw new PasskeyError("UNSUPPORTED_ERROR", "Browser did not expose SPKI public key on passkey");
      }
      const publicKey65 = extractUncompressedP256FromSpki(new Uint8Array(spki));
      const rawId = new Uint8Array(cred.rawId);
      const credentialId = cred.id || toBase64Url(rawId);
      const keyData = buildWebAuthnKeyData(publicKey65, rawId);
      return { credentialId, rawId, publicKey65, keyData };
    } catch (err) {
      if (err instanceof PasskeyError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("NotAllowedError")) {
        throw new PasskeyError("CANCELLED", msg);
      }
      throw new PasskeyError("INVALID_INPUT", msg);
    }
  }

  async authenticate(digest32: Uint8Array, rpId: string, credentialId?: string): Promise<PasskeyAssertion> {
    if (!(await this.isAvailable())) {
      throw new PasskeyError("UNSUPPORTED_ERROR", "WebAuthn is not supported in this browser");
    }
    const challenge = new Uint8Array(digest32);
    const allowCredentials: PublicKeyCredentialDescriptor[] | undefined = credentialId
      ? [{ id: new Uint8Array(fromBase64Url(credentialId)), type: "public-key" }]
      : undefined;

    try {
      const cred = (await globalThis.navigator.credentials.get({
        publicKey: {
          challenge,
          rpId,
          timeout: 60_000,
          userVerification: "required",
          allowCredentials,
        },
      })) as PublicKeyCredential | null;

      if (!cred) {
        throw new PasskeyError("NO_CREDENTIAL", "No passkey credential returned");
      }
      const resp = cred.response as AuthenticatorAssertionResponse;
      const authenticatorData = new Uint8Array(resp.authenticatorData);
      const clientData = new Uint8Array(resp.clientDataJSON);
      const signature64 = derToCompactLowS(new Uint8Array(resp.signature));
      const packedScValXdr = new Uint8Array(
        packWebAuthnSigData({ signature64, authenticatorData, clientData }).toXDR(),
      );

      return {
        credentialId: cred.id,
        authenticatorData,
        clientData,
        signature64,
        packedScValXdr,
      };
    } catch (err) {
      if (err instanceof PasskeyError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("NotAllowedError")) {
        throw new PasskeyError("CANCELLED", msg);
      }
      throw new PasskeyError("INVALID_INPUT", msg);
    }
  }
}
