import { derToCompactLowS, fromBase64Url, packWebAuthnSigData } from "./auth.js";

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
