import { StellarWalletsKit } from "@creit-tech/stellar-wallets-kit/sdk";
import { FreighterModule } from "@creit-tech/stellar-wallets-kit/modules/freighter";
import { xBullModule } from "@creit-tech/stellar-wallets-kit/modules/xbull";
import { AlbedoModule } from "@creit-tech/stellar-wallets-kit/modules/albedo";
import { LobstrModule } from "@creit-tech/stellar-wallets-kit/modules/lobstr";
import { HanaModule } from "@creit-tech/stellar-wallets-kit/modules/hana";
import { LedgerModule } from "@creit-tech/stellar-wallets-kit/modules/ledger";
import { Networks } from "@creit-tech/stellar-wallets-kit/types";
import { TransactionBuilder, rpc, type xdr } from "@stellar/stellar-sdk";
import {
  BrowserWebAuthnAdapter,
  buildExternalContractTxXdr,
  deployAndFundPasskeySmartAccount,
  executeSmartAccountContractCall,
  fundViaFriendbot,
  getTestnetConfig,
  submitAndPoll,
} from "@kyroos/sdk";

export interface PasskeySession {
  kind: "smart-account";
  address: string;
  credentialId: string;
  publicKeyHex: string;
}

export interface ExternalWalletSession {
  kind: "external";
  address: string;
  walletName?: string;
}

export type ActiveSession = PasskeySession | ExternalWalletSession | null;

const STORAGE_KEY = "kyroos.testnet.session.v1";
const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

let kitInitialized = false;

export function ensureWalletKit(): void {
  if (kitInitialized || typeof window === "undefined") return;
  StellarWalletsKit.init({
    network: Networks.TESTNET,
    modules: [
      new FreighterModule(),
      new xBullModule(),
      new AlbedoModule(),
      new LobstrModule(),
      new HanaModule(),
      new LedgerModule(),
    ],
  });
  kitInitialized = true;
}

export function loadSavedSession(): ActiveSession {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as ActiveSession) : null;
  } catch {
    return null;
  }
}

export function saveSession(session: ActiveSession): void {
  if (typeof localStorage === "undefined") return;
  if (!session) {
    localStorage.removeItem(STORAGE_KEY);
  } else {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  }
}

export function hexToUint8(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function createAndFundPasskeyAccount(label = "Kyroos Vault"): Promise<{
  session: PasskeySession;
  deployTxHash: string;
  fundTxHash: string;
}> {
  const adapter = new BrowserWebAuthnAdapter();
  const rpId = window.location.hostname || "localhost";
  const reg = await adapter.register("Kyroos Finance (Testnet)", label, rpId);
  const res = await deployAndFundPasskeySmartAccount({
    credentialId: reg.credentialId,
    publicKey65: reg.publicKey65,
  });
  const session: PasskeySession = {
    kind: "smart-account",
    address: res.contractId,
    credentialId: res.credentialId,
    publicKeyHex: res.publicKeyHex,
  };
  saveSession(session);
  void registerAccountWithKeeper(session.address, label);
  return { session, deployTxHash: res.deployTxHash, fundTxHash: res.fundTxHash };
}

export async function connectExternalStellarWallet(): Promise<ExternalWalletSession> {
  ensureWalletKit();
  const cfg = getTestnetConfig();
  const result = await StellarWalletsKit.authModal();
  try {
    const net = await StellarWalletsKit.getNetwork();
    if (net.networkPassphrase && net.networkPassphrase !== cfg.networkPassphrase) {
      throw new Error("Please switch your Stellar wallet to Testnet");
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("Testnet")) throw err;
  }
  const session: ExternalWalletSession = {
    kind: "external",
    address: result.address,
  };
  saveSession(session);
  return session;
}

export async function disconnectWallet(): Promise<void> {
  try {
    if (kitInitialized) await StellarWalletsKit.disconnect();
  } catch {
    // ignore wallet disconnect errors
  }
  saveSession(null);
}

export async function registerAccountWithKeeper(smartAccount: string, label = "Kyroos SA"): Promise<void> {
  if (!smartAccount.startsWith("C")) return;
  try {
    await fetch(`${KEEPER_URL}/api/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ smartAccount, label }),
    });
  } catch {
    // Keeper might be stopped; Discovery via Soroban getEvents also picks up active accounts
  }
}

export async function triggerKeeperProtectCheck(smartAccount: string, dryRun = false): Promise<{
  simulated: boolean;
  executed: boolean;
  txHash?: string;
  error?: string;
}> {
  const res = await fetch(`${KEEPER_URL}/api/protect`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ smartAccount, dryRun }),
  });
  const body = (await res.json()) as {
    simulated?: boolean;
    executed?: boolean;
    txHash?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(body.error ?? `Keeper request failed (${res.status})`);
  }
  return {
    simulated: Boolean(body.simulated),
    executed: Boolean(body.executed),
    txHash: body.txHash,
    error: body.error,
  };
}

export async function submitSessionContractCall(
  session: ActiveSession,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<{ hash: string; returnValue?: unknown }> {
  if (!session) throw new Error("Connect a wallet or Passkey Smart Account first");
  const cfg = getTestnetConfig();

  if (session.kind === "smart-account") {
    return executeSmartAccountContractCall({
      smartAccountId: session.address,
      credentialId: session.credentialId,
      publicKey65: hexToUint8(session.publicKeyHex),
      rpId: window.location.hostname || "localhost",
      contractId,
      method,
      args,
    });
  }

  ensureWalletKit();
  const xdrStr = await buildExternalContractTxXdr({
    sourceAccount: session.address,
    contractId,
    method,
    args,
  });
  const { signedTxXdr } = await StellarWalletsKit.signTransaction(xdrStr, {
    networkPassphrase: cfg.networkPassphrase,
    address: session.address,
  });
  const server = new rpc.Server(cfg.sorobanRpc);
  const parsed = TransactionBuilder.fromXDR(signedTxXdr, cfg.networkPassphrase);
  const res = await submitAndPoll(server, parsed as never);
  return { hash: res.hash, returnValue: res.returnValue };
}

export async function fundSessionAccount(address: string): Promise<string> {
  return fundViaFriendbot(address);
}

export function stellarExpertTxUrl(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function stellarExpertContractUrl(id: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${id}`;
}

export function stellarExpertAccountUrl(addr: string): string {
  return addr.startsWith("C")
    ? `https://stellar.expert/explorer/testnet/contract/${addr}`
    : `https://stellar.expert/explorer/testnet/account/${addr}`;
}
