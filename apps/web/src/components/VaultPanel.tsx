import { useState } from "react";
import { Address } from "@stellar/stellar-sdk";
import { Vault } from "lucide-react";
import { parseFixed7 } from "./amount";
import { AmountField, TokenIcon, More, NextStep, Review, Row, useDesk } from "./Desk";
import {
  encodeBlendRequests,
  formatFixed7,
  getTestnetConfig,
  type LiveTestnetSnapshot,
} from "@kyroos/sdk";
import type { TranslationDict } from "@/i18n";
import {
  depositAssetToVaultWithWallet,
  estimateVaultCallFee,
  getActiveSmartAccountAddress,
  submitSessionContractCall,
  withdrawTokenFromVault,
  type ActiveSession,
} from "@/wallet";
import type { TxPreviewSpec } from "./TxPreviewModal";

interface Props {
  t: TranslationDict;
  session: ActiveSession;
  balances7: { xlm7: bigint; usdc7: bigint } | null;
  realSnapshot: LiveTestnetSnapshot | null;
  onSessionUpdated: (session: ActiveSession) => void;
  onProgress: (msg: string | null) => void;
  onRequestPreview: (spec: TxPreviewSpec) => void;
  onTxSuccess: (msg: string, hash?: string) => void;
}

export function VaultPanel({
  t,
  session,
  balances7,
  realSnapshot,
  onSessionUpdated,
  onProgress,
  onRequestPreview,
  onTxSuccess,
}: Props) {
  const cfg = getTestnetConfig();
  const activeSa = getActiveSmartAccountAddress(session);
  const {words,c,locale} = useDesk();
  const [asset, setAsset] = useState<"USDC"|"XLM">("USDC");
  const [stableAction, setStableAction] = useState<"deposit" | "withdraw" | "repay">("deposit");
  const [stableAmount, setStableAmount] = useState("");
  const [xlmAction, setXlmAction] = useState<"deposit" | "withdraw">("deposit");
  const [xlmAmount, setXlmAmount] = useState("");
  const [withdrawDest, setWithdrawDest] = useState(session?.kind === "external" ? session.address : "");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedTokenId = cfg.tokens.blendUsdc;
  const selectedPoolId = cfg.blendV2.pool;

  const stableBalance7 = balances7?.usdc7 ?? realSnapshot?.walletUsdcBalance7 ?? null;
  const xlmBalance7 = balances7?.xlm7 ?? realSnapshot?.walletXlmBalance7 ?? null;

  const stable = asset === "USDC";
  const action = stable ? stableAction : xlmAction;
  const amount = stable ? stableAmount : xlmAmount;
  const balance = stable ? stableBalance7 : xlmBalance7;
  const setAmount = stable ? setStableAmount : setXlmAmount;
  const units = parseFixed7(amount);
  const receiving = session?.kind === "smart-account" && action === "deposit";
  const validDestination = () => {
    const address = withdrawDest.trim();
    if (!/^[GC]/.test(address) || address === activeSa) return false;
    try { Address.fromString(address); return true; } catch { return false; }
  };
  const issue = amount && !units ? "Enter a positive amount with up to seven decimal places."
    : !session ? null
    : action !== "deposit" && !activeSa ? "Set up your smart account with a deposit first."
    : action !== "deposit" && balance === null ? c.read
    : action === "repay" && !realSnapshot?.debtUsdc7 ? "There is no debt to repay."
    : !units ? "Enter an amount to continue."
    : action !== "deposit" && balance !== null && units > balance ? "This exceeds your available balance."
    : action === "repay" && realSnapshot && units > realSnapshot.debtUsdc7 ? "This exceeds your current debt."
    : action === "withdraw" && !validDestination() ? "Enter a different Stellar wallet or contract address."
    : null;

  const handleStableSubmit = () => {
    if (!session || issue) return;
    const amt7 = parseFixed7(stableAmount);
    if (amt7 <= 0n) {
      setErrorMsg("Enter a positive USDC amount.");
      return;
    }
    setErrorMsg(null);

    if (stableAction === "deposit") {
      if (session.kind !== "external") {
        setErrorMsg("Connect a G... Stellar wallet or send directly to your Passkey Vault C... address.");
        return;
      }
      onRequestPreview({
        title: `Deposit ${stableAmount} Blend USDC to Smart Account`,
        contractId: selectedTokenId,
        method: "transfer",
        summaryLines: [
          ...(!activeSa ? ["Your wallet will first request approval to create a smart account on Testnet."] : []),
          `Moves ${stableAmount} Blend USDC (${selectedTokenId.slice(0, 6)}…) from your wallet into your own Smart Account`,
          "This reserve earns no yield. Clutch uses it first when your signed rule allows repayment.",
        ],
        bounds: ["Non-custodial: only your signature or bounded policy can act on these funds"],
        worstCaseCost: `${stableAmount} USDC plus network fees`,
        rawArgsJson: JSON.stringify({ from: session.address, to: activeSa ?? "auto", amount_7: amt7.toString() }, null, 2),
        onConfirm: async () => {
          try {
            const res = await depositAssetToVaultWithWallet(session, selectedTokenId, amt7, onProgress);
            onSessionUpdated(res.session);
            setAmount("");
            onTxSuccess(`Deposited ${stableAmount} Blend USDC to Smart Account`, res.hash);
          } finally {
            onProgress(null);
          }
        },
      });
      return;
    }

    if (!activeSa) {
      setErrorMsg("Activate your Smart Account before withdrawing or repaying.");
      return;
    }

    if (stableAction === "repay") {
      const saVal = Address.fromString(activeSa).toScVal();
      const reqs = encodeBlendRequests([{ address: selectedTokenId, amount7: amt7, requestType: 5 }]);
      onRequestPreview({
        title: `Repay ${stableAmount} Blend USDC from Smart Account`,
        contractId: selectedPoolId,
        method: "submit",
        summaryLines: [
          `Repays ${stableAmount} Blend USDC debt on ${t.realBlendPoolLabel}`,
          "Direct owner action: executes immediately from your Smart Account buffer",
        ],
        bounds: ["Direct owner transaction via BlendPool::submit(Repay) from your Smart Account"],
        worstCaseCost: "Stellar network fees apply",
        rawArgsJson: JSON.stringify({ account: activeSa, pool: selectedPoolId, repay_7: amt7.toString() }, null, 2),
        estimateFee: () => estimateVaultCallFee(session, selectedPoolId, "submit", [saVal, saVal, saVal, reqs]),
        onConfirm: async () => {
          const res = await submitSessionContractCall(session, selectedPoolId, "submit", [saVal, saVal, saVal, reqs]);
          setAmount("");
          onTxSuccess(`Repaid ${stableAmount} Blend USDC from vault`, res.hash);
        },
      });
      return;
    }

    const dest = withdrawDest.trim();
    if (!dest.startsWith("G") && !dest.startsWith("C")) {
      setErrorMsg("Enter a valid destination Stellar address (G... or C...).");
      return;
    }
    onRequestPreview({
      title: `Withdraw ${stableAmount} Blend USDC from Smart Account`,
      contractId: selectedTokenId,
      method: "transfer",
      summaryLines: [`Transfers ${stableAmount} Blend USDC from your Smart Account back to ${dest}`],
      bounds: ["Requires owner Wallet/Passkey authorization; keepers can NEVER withdraw"],
      worstCaseCost: "Stellar network fees apply",
      rawArgsJson: JSON.stringify({ from: activeSa, to: dest, amount_7: amt7.toString() }, null, 2),
      onConfirm: async () => {
        const res = await withdrawTokenFromVault(session, selectedTokenId, dest, amt7);
        setAmount("");
        onTxSuccess(`Withdrew ${stableAmount} Blend USDC`, res.hash);
      },
    });
  };

  const handleXlmSubmit = () => {
    if (!session || issue) return;
    const amt7 = parseFixed7(xlmAmount);
    if (amt7 <= 0n) {
      setErrorMsg("Enter a positive XLM amount.");
      return;
    }
    setErrorMsg(null);

    if (xlmAction === "deposit") {
      if (session.kind !== "external") {
        setErrorMsg("Send XLM directly or use +Friendbot for Passkey accounts.");
        return;
      }
      onRequestPreview({
        title: `Deposit ${xlmAmount} XLM to Smart Account`,
        contractId: cfg.tokens.xlmSac,
        method: "transfer",
        summaryLines: [
          ...(!activeSa ? ["Your wallet will first request approval to create a smart account on Testnet."] : []),
          `Moves ${xlmAmount} XLM into your Smart Account reserve`,
          "Idle XLM stays outside Blend and is not used for automatic repayment.",
        ],
        bounds: ["Owner custody only"],
        worstCaseCost: `${xlmAmount} XLM plus network fees`,
        rawArgsJson: JSON.stringify({ from: session.address, to: activeSa ?? "auto", amount_7: amt7.toString() }, null, 2),
        onConfirm: async () => {
          try {
            const res = await depositAssetToVaultWithWallet(session, cfg.tokens.xlmSac, amt7, onProgress);
            onSessionUpdated(res.session);
            setAmount("");
            onTxSuccess(`Deposited ${xlmAmount} XLM to Smart Account`, res.hash);
          } finally {
            onProgress(null);
          }
        },
      });
      return;
    }

    if (!activeSa) {
      setErrorMsg("Activate your Smart Account before withdrawing XLM.");
      return;
    }
    const dest = withdrawDest.trim();
    if (!dest.startsWith("G") && !dest.startsWith("C")) {
      setErrorMsg("Enter a valid destination Stellar address (G... or C...).");
      return;
    }
    onRequestPreview({
      title: `Withdraw ${xlmAmount} XLM from Smart Account`,
      contractId: cfg.tokens.xlmSac,
      method: "transfer",
      summaryLines: [`Withdraws ${xlmAmount} XLM from your Smart Account to ${dest}`],
      bounds: ["Requires owner authorization; zero keeper withdrawal rights"],
      worstCaseCost: "Stellar network fees apply",
      rawArgsJson: JSON.stringify({ from: activeSa, to: dest, amount_7: amt7.toString() }, null, 2),
      onConfirm: async () => {
        const res = await withdrawTokenFromVault(session, cfg.tokens.xlmSac, dest, amt7);
        setAmount("");
        onTxSuccess(`Withdrew ${xlmAmount} XLM`, res.hash);
      },
    });
  };

  const help = action === "withdraw" ? "Transfer funds out of your smart account. Check the full destination before signing."
    : action === "repay" ? "Pay down your Blend loan now using the USDC in this vault."
    : stable ? words.depositHint
    : "Move XLM into your smart account. This does not supply it to Blend.";
  return <div className="dash-grid">
    <section className="dash-card">
      <div className="dash-head">
        <h2>{stable ? c.saved : "XLM"}</h2>
        <div className="vault-assets" role="group" aria-label={{en:"Vault asset",bn:"ভল্টের সম্পদ",hi:"वॉल्ट एसेट"}[locale]}>
          {(["USDC","XLM"] as const).map(token=>
            <button key={token} type="button" aria-pressed={token===asset} onClick={()=>{
              if(token===asset)return;
              setAsset(token);
              setErrorMsg(null);
              setStableAmount("");
              setXlmAmount("");
              setStableAction("deposit");
              setXlmAction("deposit");
            }}><TokenIcon symbol={token} size={21}/>{token}</button>)}
        </div>
      </div>
      <div className="dash-tabs" role="group" aria-label={t.tabVault}>
        {(["deposit","withdraw","repay"] as const).map(item => item === "repay" && !stable ? null :
          <button key={item} aria-pressed={item === action} onClick={()=>{
            if (item === action) return;
            if (stable) setStableAction(item); else if (item !== "repay") setXlmAction(item);
            setAmount(""); setErrorMsg(null); setWithdrawDest(session?.kind === "external" ? session.address : "");
          }}>{words[item]}</button>)}
      </div>
      {receiving ? <>
        <p className="dash-note">Send {stable ? "Blend Testnet USDC" : "Testnet XLM"} to this smart account from a Stellar wallet that supports contract addresses.</p>
        <code>{activeSa}</code>
        {stable && <p className="dash-note">Check the token contract before sending.<br/>{selectedTokenId}</p>}
      </> : <>
        <p className="dash-note">{help}</p>
        {balance !== null && <Row label="Available in your vault">{formatFixed7(balance,7)} {asset}</Row>}
        {action === "deposit" && session && !activeSa && <p className="dash-warning">Your first deposit also requests approval to create your smart account.</p>}
        <AmountField id="vault-amount" value={amount} set={v=>{setAmount(v);setErrorMsg(null);}} symbol={asset}/>
        {action === "withdraw" && <label className="dash-field">Destination address
          <input value={withdrawDest} placeholder="G… or C…" autoComplete="off" onChange={e=>setWithdrawDest(e.target.value)}/>
        </label>}
        {balance !== null && !!units && !issue && <Row label="Balance after this action">{formatFixed7(action === "deposit" ? balance+units : balance-units,7)} {asset}</Row>}
        {action === "withdraw" && stable && <p className="dash-warning">Withdrawing USDC leaves less available for automatic repayment.</p>}
        {errorMsg && <p className="dash-warning">{errorMsg}</p>}
        <Review label={words[action]+" "+asset} issue={issue} run={stable ? handleStableSubmit : handleXlmSubmit}/>
      </>}
    </section>
    <aside className="dash-card">
      <div className="dash-head"><h2>{session ? words.balances : words.reserveHelp}</h2><Vault size={22}/></div>
      {session && <div>
        <Row label={c.saved}>{stableBalance7 === null ? "—" : formatFixed7(stableBalance7, 2)+" USDC"}</Row>
        <Row label="Idle XLM">{xlmBalance7 === null ? "—" : formatFixed7(xlmBalance7,2)+" XLM"}</Row>
        <Row label={c.debt}>{realSnapshot ? formatFixed7(realSnapshot.debtUsdc7,2)+" USDC" : "—"}</Row>
      </div>}
      {stable ? <>
        <p className="dash-note">Clutch uses available USDC first. Adding money alone does not switch on protection. Open Clutch to set and sign your rule.</p>
        <p className="dash-note">{t.yieldNotEnabledLine}</p>
        <p className="dash-warning">{realSnapshot?.policyState?.reserveOnly ? c.riskReserveOnly : c.risk}</p>
      </> : <p className="dash-note">XLM {t.xlmReserveUnusedLabel}. Idle XLM is separate from the collateral you supply on Blend.</p>}
      <NextStep view="vault"/>
      <More title="Who can move funds?">{t.vaultOwnerStatement} Withdrawals need an owner signature, available funds and no repayment in progress.</More>
    </aside>
  </div>;
}
