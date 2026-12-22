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
