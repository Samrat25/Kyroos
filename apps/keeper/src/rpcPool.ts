export interface RpcProvider {
  name: string;
  url: string;
  getLatestLedger(): Promise<number>;
}

/**
 * Dual-RPC round-pinned pool:
 * Pins a single healthy RPC endpoint for an entire ledger round so reads stay consistent,
 * and fails over to backup RPC only between rounds.
 */
export class DualRpcPool {
  private readonly providers: RpcProvider[];
  private activeIdx = 0;

  constructor(providers: RpcProvider[]) {
    if (providers.length === 0) {
      throw new Error("At least one RPC provider is required");
    }
    this.providers = providers;
  }

  async pinForRound(): Promise<{ provider: RpcProvider; latestLedger: number }> {
    const startIdx = this.activeIdx;
    for (let offset = 0; offset < this.providers.length; offset++) {
      const idx = (startIdx + offset) % this.providers.length;
      const candidate = this.providers[idx]!;
      try {
        const latestLedger = await candidate.getLatestLedger();
        this.activeIdx = idx;
        return { provider: candidate, latestLedger };
      } catch {
        // Fail over cleanly to next provider between rounds
      }
    }
    throw new Error("All Soroban RPC providers unreachable for this round");
  }
}

export class HttpSorobanRpcProvider implements RpcProvider {
  readonly name: string;
  readonly url: string;

  constructor(name: string, url: string) {
    this.name = name;
    this.url = url;
  }

  async getLatestLedger(): Promise<number> {
    const res = await fetch(this.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLatestLedger" }),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) {
      throw new Error(`RPC HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: { sequence?: number } };
    if (typeof json.result?.sequence !== "number") {
      throw new Error("Malformed getLatestLedger response");
    }
    return json.result.sequence;
  }
}
