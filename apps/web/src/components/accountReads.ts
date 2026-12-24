import { Address, Asset, rpc, xdr } from "@stellar/stellar-sdk";
import { fetchWithTimeout, getTestnetConfig } from "@kyroos/sdk";
import { parseFixed7 } from "./amount.ts";

const cfg=getTestnetConfig();
type Balance={asset_type:string;asset_code?:string;asset_issuer?:string;balance:string;selling_liabilities:string};
export interface Funding {xlm:bigint; usdc:bigint|null; trust:boolean; minimum:bigint; headroom:bigint}
export async function funding(owner:string):Promise<Funding> {
  const [acc,ledgers]=await Promise.all([fetchWithTimeout(cfg.horizon+"/accounts/"+owner),fetchWithTimeout(cfg.horizon+"/ledgers?order=desc&limit=1")]);
  if(!acc.ok || !ledgers.ok)throw Error("Horizon unavailable");
  const a=await acc.json(), l=await ledgers.json();
  const native=a.balances.find((b:Balance)=>b.asset_type==="native");
  const line=a.balances.find((b:Balance)=>b.asset_issuer && b.asset_code &&
    new Asset(b.asset_code,b.asset_issuer).contractId(cfg.networkPassphrase)===cfg.tokens.blendUsdc);
  const minimum=BigInt(2+a.subentry_count+a.num_sponsoring-a.num_sponsored)*BigInt(l._embedded.records[0].base_reserve_in_stroops);
  const xlm=parseFixed7(native.balance);
  return {xlm,usdc:line?parseFixed7(line.balance):null,trust:!!line,minimum,headroom:xlm-minimum-parseFixed7(native.selling_liabilities)};
}
export async function lifetime(sa:string, rule:number|null) {
  const k=cfg.kyroos;
  const keys=[sa,k.dualOracleGuard,k.kyroosPolicy,k.kyroosProtector,k.swapAdapter].map(id=>new Address(id));
  const ledgerKey=(addr:Address,key=xdr.ScVal.scvLedgerKeyContractInstance())=>xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({contract:addr.toScAddress(),key,durability:xdr.ContractDataDurability.persistent()}));
  const targets=keys.map(a=>ledgerKey(a));
  if(rule!==null){
    for(const tag of ["AccountParams","Runtime","InstalledRules","RuleBound","AccountRule"]){
      const args=[xdr.ScVal.scvSymbol(tag),new Address(sa).toScVal()];
      if(tag==="RuleBound")args.push(xdr.ScVal.scvU32(rule));
      targets.push(ledgerKey(new Address(tag==="AccountRule"?k.kyroosProtector:k.kyroosPolicy),xdr.ScVal.scvVec(args)));
    }
  }
  const r=await new rpc.Server(cfg.sorobanRpc).getLedgerEntries(...targets);
  if(r.entries.length!==targets.length || r.entries.some(e=>e.liveUntilLedgerSeq==null))return null;
  return Math.min(...r.entries.map(e=>e.liveUntilLedgerSeq!-r.latestLedger));
}
export type Cycle={ledger:number;smartAccount:string;wouldHaveDone:string;reason:string;createdAt:number};
export async function loadCycles(base:string,account:string) {
  const response=await fetchWithTimeout(base+"/api/shadow-logs?pool=testnet");
  if(!response.ok)throw Error("Decision log unavailable");
  const {testnetShadowLogs}=await response.json() as {testnetShadowLogs:Cycle[]};
  return testnetShadowLogs.filter(row=>row.smartAccount===account).slice(0,30);
}
