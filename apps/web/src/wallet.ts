import { StellarWalletsKit } from "@creit-tech/stellar-wallets-kit/sdk";
import { FreighterModule } from "@creit-tech/stellar-wallets-kit/modules/freighter";
import { xBullModule } from "@creit-tech/stellar-wallets-kit/modules/xbull";
import { AlbedoModule } from "@creit-tech/stellar-wallets-kit/modules/albedo";
import { LobstrModule } from "@creit-tech/stellar-wallets-kit/modules/lobstr";
import { HanaModule } from "@creit-tech/stellar-wallets-kit/modules/hana";
import { LedgerModule } from "@creit-tech/stellar-wallets-kit/modules/ledger";
import { Networks } from "@creit-tech/stellar-wallets-kit/types";
import { Address, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import {
  BrowserWebAuthnAdapter,
  buildDelegatedSmartAccountCallXdr,
  buildDelegatedSmartAccountDeployXdr,
  buildDepositAssetToSmartAccountXdr,
  buildDepositXlmToSmartAccountXdr,
  buildExternalContractTxXdr,
  deployAndFundPasskeySmartAccount,
  discoverDelegatedSmartAccount,
  estimateContractCallFeeXlm7,
  executeSmartAccountContractCall,
  fetchTokenBalances7,
  fetchWithTimeout,
  formatFixed7,
  fundViaFriendbot,
  getTestnetConfig,
  isContractDeployed,
  simulateProtectPermissionlessClient,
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
  linkedSmartAccount?: string;
  walletName?: string;
}

export type ActiveSession = PasskeySession | ExternalWalletSession | null;

const STORAGE_KEY = "kyroos.testnet.session.v1";
const OWNER_SA_PREFIX = "kyroos.testnet.sa-owner.v1:";
const KEEPER_URL = (import.meta.env.VITE_KEEPER_URL as string | undefined) ?? "http://127.0.0.1:8787";

export function formatWalletError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  if (err && typeof err === "object") {
    const o = err as Record<string, unknown>;
    if (typeof o.message === "string" && o.message.trim()) return o.message;
    if (o.error && typeof o.error === "object") {
      const inner = o.error as Record<string, unknown>;
      if (typeof inner.message === "string" && inner.message.trim()) return inner.message;
    }
    try {
      return JSON.stringify(err);
    } catch {
      // fall through
    }
  }
  return String(err);
}

async function signWithWalletKit(xdrStr: string, address: string): Promise<string> {
  ensureWalletKit();
  const cfg = getTestnetConfig();
  let result: { signedTxXdr?: string };
  try {
    result = await StellarWalletsKit.signTransaction(xdrStr, {
      networkPassphrase: cfg.networkPassphrase,
      address,
    });
  } catch (err) {
    throw new Error(formatWalletError(err));
  }
  if (!result?.signedTxXdr) {
    throw new Error("Wallet closed or did not return signed transaction XDR");
  }
  return result.signedTxXdr;
}

export function getActiveSmartAccountAddress(session: ActiveSession): string | null {
  if (!session) return null;
  if (session.kind === "smart-account") return session.address;
  return session.linkedSmartAccount ?? null;
}

export function getActivePositionAddress(session: ActiveSession): string | null {
  if (!session) return null;
  if (session.kind === "smart-account") return session.address;
  return session.linkedSmartAccount ?? session.address;
}

function getSavedOwnerSmartAccount(ownerAddress: string): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(`${OWNER_SA_PREFIX}${ownerAddress}`);
  } catch {
    return null;
  }
}

function setSavedOwnerSmartAccount(ownerAddress: string, contractId: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(`${OWNER_SA_PREFIX}${ownerAddress}`, contractId);
  } catch {
    // ignore storage errors
  }
}

let kitInitialized = false;

export function ensureWalletKit(): void {
  if (kitInitialized || typeof window === "undefined") return;
  const varialModule = new FreighterModule();
  varialModule.productName = "Varial (formerly Freighter)";
  StellarWalletsKit.init({
    network: Networks.TESTNET,
    modules: [
      varialModule,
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
  const savedSa = getSavedOwnerSmartAccount(result.address);
  let linkedSmartAccount: string | undefined;
  if (savedSa && (await isContractDeployed(savedSa))) {
    linkedSmartAccount = savedSa;
  } else {
    const discovered = await discoverDelegatedSmartAccount(result.address).catch(() => null);
    if (discovered) {
      linkedSmartAccount = discovered;
      setSavedOwnerSmartAccount(result.address, discovered);
    }
  }
  const session: ExternalWalletSession = {
    kind: "external",
    address: result.address,
    ...(linkedSmartAccount ? { linkedSmartAccount } : {}),
  };
  saveSession(session);
  if (linkedSmartAccount) {
    void registerAccountWithKeeper(linkedSmartAccount, `Wallet SA (${result.address.slice(0, 6)})`);
  }
  return session;
}

export async function deployLinkedSmartAccountWithWallet(session: ExternalWalletSession): Promise<{
  session: ExternalWalletSession;
  contractId: string;
  txHash: string;
  feePaidXlm7: bigint;
}> {
  ensureWalletKit();
  const cfg = getTestnetConfig();

  const MAX_DEPLOY_SALT_ATTEMPTS = 20;
  // Pick next undeployed deterministic salt index if default index is taken
  let nonceIndex = 0;
  let prepDeploy = await buildDelegatedSmartAccountDeployXdr({
    ownerAddress: session.address,
    nonceIndex,
  });
  while (await isContractDeployed(prepDeploy.predictedContractId)) {
    // Wait: if already deployed and owned by this user, link it directly instead of failing deploy!
    if (nonceIndex === 0 && !session.linkedSmartAccount) {
      setSavedOwnerSmartAccount(session.address, prepDeploy.predictedContractId);
      const linked: ExternalWalletSession = { ...session, linkedSmartAccount: prepDeploy.predictedContractId };
      saveSession(linked);
      void registerAccountWithKeeper(prepDeploy.predictedContractId, `Wallet SA (${session.address.slice(0, 6)})`);
      return { session: linked, contractId: prepDeploy.predictedContractId, txHash: "already-deployed", feePaidXlm7: 0n };
    }
    nonceIndex += 1;
    if (nonceIndex >= MAX_DEPLOY_SALT_ATTEMPTS) {
      throw new Error(`Could not find an unused vault salt index within ${MAX_DEPLOY_SALT_ATTEMPTS} attempts`);
    }
    prepDeploy = await buildDelegatedSmartAccountDeployXdr({
      ownerAddress: session.address,
      nonceIndex,
    });
  }

  const signedTxXdr = await signWithWalletKit(prepDeploy.xdr, session.address);
  const server = new rpc.Server(cfg.sorobanRpc);
  const parsed = TransactionBuilder.fromXDR(signedTxXdr, cfg.networkPassphrase);
  const res = await submitAndPoll(server, parsed as never);
  const contractId =
    typeof res.returnValue === "string" && res.returnValue.startsWith("C")
      ? res.returnValue
      : prepDeploy.predictedContractId;

  const updated: ExternalWalletSession = {
    ...session,
    linkedSmartAccount: contractId,
  };
  saveSession(updated);
  setSavedOwnerSmartAccount(session.address, contractId);
  void registerAccountWithKeeper(contractId, `Wallet SA (${session.address.slice(0, 6)})`);
  return {
    session: updated,
    contractId,
    txHash: res.hash,
    feePaidXlm7: prepDeploy.estimatedFeeXlm7,
  };
}

export async function depositXlmToSmartAccountWithWallet(
  ownerAddress: string,
  smartAccountId: string,
  amountXlm7: bigint,
): Promise<{ hash: string; feePaidXlm7: bigint }> {
  ensureWalletKit();
  const cfg = getTestnetConfig();
  const { xdr: xdrStr, estimatedFeeXlm7 } = await buildDepositXlmToSmartAccountXdr({
    ownerAddress,
    smartAccountId,
    amountXlm7,
  });
  const signedTxXdr = await signWithWalletKit(xdrStr, ownerAddress);
  const server = new rpc.Server(cfg.sorobanRpc);
  const parsed = TransactionBuilder.fromXDR(signedTxXdr, cfg.networkPassphrase);
  const res = await submitAndPoll(server, parsed as never);
  return { hash: res.hash, feePaidXlm7: estimatedFeeXlm7 };
}

/**
 * Ensures an external wallet user has an active non-custodial Personal Vault (OZ v0.8.0 Smart Account)
 * and moves only the exact XLM shortfall (`requiredXlm7 - currentVaultXlm7`) from their connected wallet.
 */
export async function ensureProtectedVaultAndBalance(
  session: ExternalWalletSession,
  requiredXlm7: bigint,
  onProgress?: (status: string) => void,
): Promise<{
  session: ExternalWalletSession;
  vaultAddress: string;
  createdVault: boolean;
  depositedXlm7: bigint;
}> {
  let current = session;
  let createdVault = false;

  if (!current.linkedSmartAccount || !(await isContractDeployed(current.linkedSmartAccount))) {
    onProgress?.("Activating your non-custodial Personal Vault (approve wallet popup)...");
    const deployed = await deployLinkedSmartAccountWithWallet(current);
    current = deployed.session;
    createdVault = deployed.txHash !== "already-deployed";
  }

  const vaultAddress = current.linkedSmartAccount!;
  let depositedXlm7 = 0n;

  if (requiredXlm7 > 0n) {
    const balances = await fetchTokenBalances7(vaultAddress);
    if (balances.xlm7 < requiredXlm7) {
      const shortfall7 = requiredXlm7 - balances.xlm7;
      onProgress?.(
        `Moving ${formatFixed7(shortfall7, 2)} XLM from Wallet to your Personal Vault (approve wallet popup)...`,
      );
      await depositXlmToSmartAccountWithWallet(current.address, vaultAddress, shortfall7);
      depositedXlm7 = shortfall7;
    }
  }

  return { session: current, vaultAddress, createdVault, depositedXlm7 };
}

export interface GuidedTxStep {
  id: string;
  label: string;
  detail: string;
  buttonText: string;
  execute: () => Promise<{ hash?: string; message?: string }>;
}

/**
 * Builds a sequential 1-click-per-popup stepper so browser wallet extensions never
 * block background 2nd/3rd popups or stall inside an opaque spinner loop.
 */
export function buildVaultPreflightSteps(params: {
  session: ExternalWalletSession;
  requiredXlm7: bigint;
  currentVaultXlm7: bigint;
  onSessionUpdated: (s: ExternalWalletSession) => void;
  finalStep: {
    id: string;
    label: string;
    detail: string;
    buttonText: string;
    run: (readySession: ExternalWalletSession, vaultAddress: string) => Promise<{ hash?: string; message?: string }>;
  };
}): GuidedTxStep[] {
  let latestSession: ExternalWalletSession = params.session;
  const steps: GuidedTxStep[] = [];
  const needsVault = !latestSession.linkedSmartAccount;

  if (needsVault) {
    steps.push({
      id: "activate-vault",
      label: "Activate Personal Vault",
      detail: "One-time OZ v0.8.0 self-custody setup",
      buttonText: "Step 1: Activate Vault (Wallet Popup)",
      execute: async () => {
        const res = await deployLinkedSmartAccountWithWallet(latestSession);
        latestSession = res.session;
        params.onSessionUpdated(res.session);
        return { hash: res.txHash !== "already-deployed" ? res.txHash : undefined };
      },
    });
  }

  const approxShortfall7 =
    params.requiredXlm7 > 0n
      ? needsVault
        ? params.requiredXlm7
        : params.requiredXlm7 > params.currentVaultXlm7
          ? params.requiredXlm7 - params.currentVaultXlm7
          : 0n
      : 0n;

  if (approxShortfall7 > 0n) {
    steps.push({
      id: "transfer-xlm",
      label: `Transfer ${formatFixed7(approxShortfall7, 2)} XLM`,
      detail: "Moves XLM from Wallet G… to Vault C…",
      buttonText: `Step ${steps.length + 1}: Transfer ${formatFixed7(approxShortfall7, 2)} XLM (Wallet Popup)`,
      execute: async () => {
        const vaultId = latestSession.linkedSmartAccount;
        if (!vaultId) {
          throw new Error("Personal Vault not activated yet");
        }
        const balances = await fetchTokenBalances7(vaultId);
        const exactShortfall =
          params.requiredXlm7 > balances.xlm7 ? params.requiredXlm7 - balances.xlm7 : 0n;
        if (exactShortfall <= 0n) {
          return {};
        }
        const res = await depositXlmToSmartAccountWithWallet(
          latestSession.address,
          vaultId,
          exactShortfall,
        );
        return { hash: res.hash };
      },
    });
  }

  steps.push({
    id: params.finalStep.id,
    label: params.finalStep.label,
    detail: params.finalStep.detail,
    buttonText:
      steps.length === 0
        ? "Confirm & Sign Transaction"
        : `Step ${steps.length + 1}: ${params.finalStep.buttonText}`,
    execute: async () => {
      const vaultId = latestSession.linkedSmartAccount;
      if (!vaultId) {
        throw new Error("Personal Vault not activated yet");
      }
      return params.finalStep.run(latestSession, vaultId);
    },
  });

  return steps;
}

export async function depositAssetToVaultWithWallet(
  session: ExternalWalletSession,
  assetContractId: string,
  amount7: bigint,
  onProgress?: (status: string) => void,
): Promise<{ session: ExternalWalletSession; hash: string; feePaidXlm7: bigint }> {
  ensureWalletKit();
  const cfg = getTestnetConfig();
  const ensured = await ensureProtectedVaultAndBalance(session, 0n, onProgress);
  onProgress?.("Transferring asset from Wallet to Personal Vault (approve wallet popup)...");
  const { xdr: xdrStr, estimatedFeeXlm7 } = await buildDepositAssetToSmartAccountXdr({
    ownerAddress: ensured.session.address,
    smartAccountId: ensured.vaultAddress,
    assetContractId,
    amount7,
  });
  const signedTxXdr = await signWithWalletKit(xdrStr, ensured.session.address);
  const server = new rpc.Server(cfg.sorobanRpc);
  const parsed = TransactionBuilder.fromXDR(signedTxXdr, cfg.networkPassphrase);
  const res = await submitAndPoll(server, parsed as never);
  return { session: ensured.session, hash: res.hash, feePaidXlm7: estimatedFeeXlm7 };
}

export async function withdrawTokenFromVault(
  session: ActiveSession,
  assetContractId: string,
  recipientAddress: string,
  amount7: bigint,
): Promise<{ hash: string }> {
  const vaultId = getActiveSmartAccountAddress(session);
  if (!session || !vaultId) {
    throw new Error("Activate your Personal Vault first");
  }
  if (amount7 <= 0n) {
    throw new Error("Withdraw amount must be positive");
  }
  const res = await submitSessionContractCall(session, assetContractId, "transfer", [
    Address.fromString(vaultId).toScVal(),
    Address.fromString(recipientAddress).toScVal(),
    nativeToScVal(amount7, { type: "i128" }),
  ]);
  return { hash: res.hash };
}

export async function uninstallShieldPolicy(session: ActiveSession, ruleId: number): Promise<{ hash: string }> {
  const vaultId = getActiveSmartAccountAddress(session);
  if (!session || !vaultId) {
    throw new Error("Activate your Personal Vault first");
  }
  const res = await submitSessionContractCall(session, vaultId, "remove_context_rule", [
    xdr.ScVal.scvU32(ruleId),
  ]);
  return { hash: res.hash };
}

export async function estimateVaultCallFee(
  session: ActiveSession,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<{ feeXlm7: bigint; needsRestore: boolean }> {
  return estimateContractCallFeeXlm7({
    contractId,
    method,
    args,
    sourceAccount: session?.kind === "external" ? session.address : undefined,
  });
}

export async function fetchHorizonNativeBalance7(address: string): Promise<bigint> {
  if (!address.startsWith("G")) return 0n;
  const cfg = getTestnetConfig();
  try {
    const res = await fetchWithTimeout(`${cfg.horizon}/accounts/${address}`);
    if (!res.ok) return 0n;
    const data = (await res.json()) as { balances?: Array<{ asset_type?: string; balance?: string }> };
    const nat = data.balances?.find((b) => b.asset_type === "native")?.balance ?? "0";
    const [whole = "0", frac = ""] = nat.split(".");
    const padded = (frac + "0000000").slice(0, 7);
    return BigInt(whole) * 10_000_000n + BigInt(padded);
  } catch {
    return 0n;
  }
}

export async function disconnectWallet(): Promise<void> {
  try {
    if (kitInitialized) await StellarWalletsKit.disconnect();
  } catch {
    // ignore wallet disconnect errors
  }
  saveSession(null);
}

export async function registerAccountWithKeeper(smartAccount: string, label = "Kyroos SA"): Promise<string | null> {
  if (!smartAccount.startsWith("C")) return "A smart account is required.";
  try {
    const response = await fetchWithTimeout(`${KEEPER_URL}/api/accounts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ smartAccount, label }),
    });
    if (response.ok) return null;
    return response.status === 401
      ? "Direct keeper registration requires operator authorization. Check account discovery."
      : "Keeper registration failed (HTTP " + response.status + ").";
  } catch {
    return "Keeper unreachable. Check account discovery when it reconnects.";
  }
}

export async function triggerKeeperProtectCheck(smartAccount: string, dryRun = false): Promise<{
  simulated: boolean;
  executed: boolean;
  refused?: boolean;
  healthy?: boolean;
  hfBefore7?: bigint;
  hfAfter7?: bigint;
  txHash?: string;
  error?: string;
  source: "keeper" | "static-rpc";
}> {
  try {
    const res = await fetchWithTimeout(`${KEEPER_URL}/api/protect`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ smartAccount, dryRun }),
    });
    const body = (await res.json()) as {
      simulated?: boolean;
      executed?: boolean;
      txHash?: string;
      error?: string;
      result?: { refused?: boolean; hf_before_7?: string | number; hf_after_7?: string | number };
    };
    if (res.ok) {
      return {
        simulated: Boolean(body.simulated),
        executed: Boolean(body.executed),
        refused: Boolean(body.result?.refused),
        txHash: body.txHash,
        error: body.error,
        source: "keeper",
      };
    }
  } catch {
    // Local Keeper offline (e.g. static GitHub/Cloudflare Pages hosting) -> fall back to direct Testnet RPC simulation
  }

  const sim = await simulateProtectPermissionlessClient({ smartAccount });
  return {
    simulated: sim.simulated,
    executed: false,
    refused: sim.refused,
    healthy: sim.healthy,
    hfBefore7: sim.hfBefore7,
    hfAfter7: sim.hfAfter7,
    error: sim.error,
    source: "static-rpc",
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
  const xdrStr = session.linkedSmartAccount
    ? (
        await buildDelegatedSmartAccountCallXdr({
          ownerAddress: session.address,
          smartAccountId: session.linkedSmartAccount,
          contractId,
          method,
          args,
        })
      ).xdr
    : await buildExternalContractTxXdr({
        sourceAccount: session.address,
        contractId,
        method,
        args,
      });
  const signedTxXdr = await signWithWalletKit(xdrStr, session.address);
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
