import {
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { networks, normalizePrice, normalizeTimestamp } from "@kyroos/sdk";

export interface LiveOracleRead {
  xlmRedstone14: bigint | null;
  xlmReflector14: bigint | null;
  usdcRedstone14: bigint | null;
  usdcReflector14: bigint | null;
  redstoneTsSecs: number | null;
  reflectorTsSecs: number | null;
  status: "OK" | "UNAVAILABLE";
  source: "live-testnet-rpc" | "unavailable";
}

const DUMMY_SOURCE = Keypair.fromPublicKey(
  "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
);

async function simulateRead(
  server: rpc.Server,
  contractId: string,
  method: string,
  args: xdr.ScVal[],
): Promise<unknown> {
  const account = new (await import("@stellar/stellar-sdk")).Account(DUMMY_SOURCE.publicKey(), "0");
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(account, {
    fee: "100",
    networkPassphrase: networks.testnet.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.retval) {
    throw new Error(`Simulation failed for ${contractId}.${method}`);
  }
  return scValToNative(sim.result.retval);
}

function encodeOtherAsset(symbol: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(symbol)]);
}

function encodeStellarAsset(assetId: string): xdr.ScVal {
  return xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), Address.fromString(assetId).toScVal()]);
}

function parseSep40Read(
  raw: unknown,
  decimals: number | null,
): { price14: bigint; tsSecs: number } | null {
  if (!raw || typeof raw !== "object" || decimals === null) return null;
  const obj = raw as { price?: bigint | number | string; timestamp?: bigint | number | string };
  if (obj.price === undefined || obj.price === null || obj.timestamp === undefined || obj.timestamp === null) {
    return null;
  }
  try {
    return {
      price14: normalizePrice(obj.price, decimals),
      tsSecs: normalizeTimestamp(obj.timestamp),
    };
  } catch {
    return null;
  }
}

export async function fetchLiveTestnetOraclePrices(rpcUrl: string): Promise<LiveOracleRead> {
  const server = new rpc.Server(rpcUrl);
  const redstoneSep40Id = networks.testnet.kyroos.redstoneSep40Adapter;
  const reflectorId = networks.testnet.oracles.reflectorExternalCexDex;
  const xlmSac = networks.testnet.tokens.xlmSac;
  const blendUsdc = networks.testnet.tokens.blendUsdc;

  const [rsDecRaw, refDecRaw, rsXlmRaw, rsUsdcRaw, refXlmRaw, refUsdcRaw] = await Promise.all([
    simulateRead(server, redstoneSep40Id, "decimals", []).catch(() => null),
    simulateRead(server, reflectorId, "decimals", []).catch(() => null),
    simulateRead(server, redstoneSep40Id, "lastprice", [encodeStellarAsset(xlmSac)]).catch(() => null),
    simulateRead(server, redstoneSep40Id, "lastprice", [encodeStellarAsset(blendUsdc)]).catch(() => null),
    simulateRead(server, reflectorId, "lastprice", [encodeOtherAsset("XLM")]).catch(() => null),
    simulateRead(server, reflectorId, "lastprice", [encodeOtherAsset("USDC")]).catch(() => null),
  ]);

  const rsDecimals = rsDecRaw !== null ? Number(rsDecRaw) : null;
  const refDecimals = refDecRaw !== null ? Number(refDecRaw) : null;

  const rsXlm = parseSep40Read(rsXlmRaw, rsDecimals);
  const rsUsdc = parseSep40Read(rsUsdcRaw, rsDecimals);
  const refXlm = parseSep40Read(refXlmRaw, refDecimals);
  const refUsdc = parseSep40Read(refUsdcRaw, refDecimals);

  const ok = Boolean(rsXlm && refXlm);
  return {
    xlmRedstone14: rsXlm?.price14 ?? null,
    xlmReflector14: refXlm?.price14 ?? null,
    usdcRedstone14: rsUsdc?.price14 ?? null,
    usdcReflector14: refUsdc?.price14 ?? null,
    redstoneTsSecs: rsXlm?.tsSecs ?? null,
    reflectorTsSecs: refXlm?.tsSecs ?? null,
    status: ok ? "OK" : "UNAVAILABLE",
    source: ok ? "live-testnet-rpc" : "unavailable",
  };
}
