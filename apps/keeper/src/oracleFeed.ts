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
import { networks } from "@kyroos/sdk";

export interface LiveOracleRead {
  xlmRedstone14: bigint;
  xlmReflector14: bigint;
  usdcRedstone14: bigint;
  redstoneTsSecs: number;
  reflectorTsSecs: number;
  source: "live-testnet-rpc" | "fallback";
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

export async function fetchLiveTestnetOraclePrices(rpcUrl: string): Promise<LiveOracleRead> {
  const server = new rpc.Server(rpcUrl);
  const redstoneId = networks.testnet.oracles.redstoneMultiFeedAdapter;
  const reflectorId = networks.testnet.oracles.reflectorExternalCexDex;
  const xlmSac = networks.testnet.tokens.xlmSac;

  const assetXlmEnum = xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Stellar"),
    Address.fromString(xlmSac).toScVal(),
  ]);

  const [rsXlmRaw, rsUsdcRaw, refXlmRaw] = await Promise.all([
    simulateRead(server, redstoneId, "read_price_data_for_feed", [
      nativeToScVal("XLM", { type: "string" }),
    ]),
    simulateRead(server, redstoneId, "read_price_data_for_feed", [
      nativeToScVal("USDC", { type: "string" }),
    ]),
    simulateRead(server, reflectorId, "lastprice", [assetXlmEnum]),
  ]);

  const rsXlm = rsXlmRaw as { price: bigint | number | string; package_timestamp: bigint | number };
  const rsUsdc = rsUsdcRaw as { price: bigint | number | string };
  const refXlm = refXlmRaw as { price: bigint | number | string; timestamp: bigint | number } | null;

  const xlmRedstone14 = BigInt(rsXlm.price) * 1_000_000n;
  const usdcRedstone14 = BigInt(rsUsdc.price) * 1_000_000n;
  const xlmReflector14 = refXlm ? BigInt(refXlm.price) : xlmRedstone14;
  const redstoneTsSecs = Math.floor(Number(rsXlm.package_timestamp) / 1000);
  const reflectorTsSecs = refXlm ? Number(refXlm.timestamp) : redstoneTsSecs;

  return {
    xlmRedstone14,
    xlmReflector14,
    usdcRedstone14,
    redstoneTsSecs,
    reflectorTsSecs,
    source: "live-testnet-rpc",
  };
}
