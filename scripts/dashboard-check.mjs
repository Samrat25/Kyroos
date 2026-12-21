// Read-only. No secret is passed to Chromium and no wallet is impersonated for signing.
import {createRequire} from "node:module";
import {mkdirSync} from "node:fs";
import {loadMergedEnv,assertTestnetOnly} from "./_testnet-safety.mjs";
import {getTestnetConfig,discoverDelegatedSmartAccount} from "../packages/sdk/dist/index.js";
const {chromium}=createRequire(import.meta.url)("playwright");
const {Asset,Keypair,Account,Address,TransactionBuilder,BASE_FEE,Contract,scValToNative,rpc,xdr}=createRequire(new URL("../apps/web/package.json",import.meta.url))("@stellar/stellar-sdk");
const cfg=getTestnetConfig(),env=loadMergedEnv(".");
const base="http://127.0.0.1:5174";
const keeper="http://127.0.0.1:8787";
const out="docs/screens/workspace";
const test=(condition,label)=>{console.log(condition?"PASS":"MISMATCH",label);if(!condition) process.exitCode=1};
const all=process.argv.includes("--screens"),film=process.argv.includes("--film");
const fixed=(n)=>String(n/10000000n)+"."+String(n%10000000n).padStart(7,"0");
async function direct(owner,sa){
  const server=new rpc.Server(cfg.sorobanRpc);
  async function call(id,method,...args){
    const tx=new TransactionBuilder(new Account(owner,"0"),{fee:BASE_FEE,networkPassphrase:cfg.networkPassphrase}).addOperation(new Contract(id).call(method,...args)).setTimeout(30).build();
    const reply=await server.simulateTransaction(tx);
    if(!rpc.Api.isSimulationSuccess(reply)||!reply.result)throw Error(method+" unavailable");
    return scValToNative(reply.result.retval);
  }
  const val=id=>new Address(id).toScVal();
  const pool=cfg.blendV2.pool,guard=cfg.kyroos.dualOracleGuard;
  const tokens=[cfg.tokens.xlmSac,cfg.tokens.blendUsdc];
  const [xlm,usdc,positions,X,U,xp,up,limits,ruleId]=await Promise.all([
    ...tokens.map(t=>call(t,"balance",val(sa))),call(pool,"get_positions",val(sa)),
    ...tokens.map(t=>call(pool,"get_reserve",val(t))),
    ...tokens.map(t=>call(guard,"validate_price",xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"),val(t)])).catch(()=>null)),
    call(guard,"get_config"),call(cfg.kyroos.kyroosProtector,"get_protector_rule",val(sa)).catch(()=>null)
  ]);
  const rule=typeof ruleId==="number"?await call(cfg.kyroos.kyroosPolicy,"get_policy_state",val(sa),xdr.ScVal.scvU32(ruleId)):null;
  const col=BigInt(positions.collateral[X.config.index]??0)*X.data.b_rate/1000000000000n;
  const debt=(BigInt(positions.liabilities[U.config.index]??0)*U.data.d_rate+999999999999n)/1000000000000n;
  const health=debt>0n&&xp&&up?col*xp.p_min_14*BigInt(X.config.c_factor)*BigInt(U.config.l_factor)/(debt*up.p_max_14*10000000n):null;
  return {xlm,usdc,col,debt,health,xp,up,limits,rule,X,U,positions};
}
async function run(){
  assertTestnetOnly({networkPassphrase:cfg.networkPassphrase,rpcUrl:cfg.sorobanRpc,env});
  if(env.KEEPER_EXECUTE!=="false")throw Error("Dry run required");
  const owner=Keypair.fromSecret(env.DEMO_USER_SECRET).publicKey();
  const sa=await discoverDelegatedSmartAccount(owner);
  if(!sa)throw Error("No pre-existing delegated account. No deployment attempted.");
  const status=await (await fetch(keeper+"/api/status")).json();
  test(status.running && status.executionEnabled===false && status.mode==="DRY_RUN" && !status.simulationMode,"Testnet dry run");
  const browser=await chromium.launch({channel:"chrome",headless:true});
  const problems=new Map();
  const record=key=>problems.set(key,(problems.get(key)||0)+1);
  const dir=film?"tmp/film":all?out:"tmp/dashboard-check";mkdirSync(dir,{recursive:true});
  try{
    const p=await browser.newPage({viewport:{width:1440,height:960},deviceScaleFactor:film?1.5:1,reducedMotion:"reduce"});
    // Decode the reserve responses independently. get_reserve accrues interest
    // by ledger, so two reads of an unchanged position can differ by stroops.
    const rates=[];
    p.on("response",async response=>{
      if(!response.url().startsWith(cfg.sorobanRpc))return;
      try{
        const raw=(await response.json()).result?.results?.[0]?.xdr;
        if(!raw)return;
        const r=scValToNative(xdr.ScVal.fromXDR(raw,"base64"));
        if(r?.data?.b_rate && r.data.d_rate)rates.push(r);
      }catch{ /* Other RPC calls do not return a reserve. */ }
    });
    p.on("pageerror",e=>record("JS "+e.name));
    p.on("console",m=>{
      if(m.type()==="error")record("console "+(m.text().match(/at (\w+) \(/)?.[1]??"")+" "+m.text().slice(0,70).replace(/https?:\S+/g,"endpoint").replace(/[A-Z2-7]{20,}/g,"..."))});
    p.on("requestfailed",r=>record(new URL(r.url()).hostname+" "+r.failure()?.errorText));
    p.on("response",r=>{if(r.status()>=400)record(new URL(r.url()).hostname+" HTTP "+r.status())});
    await p.addInitScript(({owner,sa})=>{
      localStorage.setItem("kyroos.testnet.session.v1",JSON.stringify({kind:"external",address:owner,linkedSmartAccount:sa}));
    },{owner,sa});
    p.setDefaultTimeout(30000);
    const shot=async name=>{
      await p.evaluate(()=>document.fonts.ready);
      if(!all || /^(light|dark)-/.test(name))await p.screenshot({path:dir+"/"+name+".png",animations:"disabled"});
      if(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))test(false,name+" overflow");
    };
    await p.goto(base,{waitUntil:"domcontentloaded",timeout:90000});
    await p.locator(".ky-art img").evaluate(i=>i.decode());
    await shot("landing");
    await p.locator(".ky-start").click();
    await p.waitForURL(base+"/app");
    async function enterOverview(){
      await p.locator(".market-workspace").waitFor({timeout:90000});
      if(p.viewportSize().width<1171)await p.locator(".meter-menu").click();
      await p.locator('button[data-view="overview"]:visible').first().click();
      await p.waitForURL("**/app?view=overview");
    }
    await enterOverview();
    await p.locator(".overview-grid").waitFor({timeout:90000});
    await p.waitForFunction(()=>document.querySelector('[data-truth="usdc"]')?.textContent?.includes(".")||document.querySelector(".rpc-warning"),null,{timeout:60000});
    await p.waitForTimeout(2800);
    test(await p.locator(".overview-grid > .meter-card").count()===5,"five Overview sections");
    await shot("overview");
    if(await p.locator(".rpc-warning").count())throw Error("UI Testnet data unavailable");
    const d=await direct(owner,sa);
    const v=key=>p.locator('[data-truth="'+key+'"]').first().textContent();
    test((await v("xlm"))===fixed(d.xlm),"exact smart account XLM");
    test((await v("usdc"))===fixed(d.usdc),"exact smart account Blend USDC");
    const hz=async path=>{
      const res=await fetch(cfg.horizon+path);
      if(!res.ok)throw Error("Horizon unavailable");
      return res.json();
    };
    const [wallet,ledger]=await Promise.all([hz("/accounts/"+owner),hz("/ledgers?limit=1&order=desc")]);
    const native=wallet.balances.find(t=>t.asset_type==="native");
    const stable=wallet.balances.find(t=>t.asset_issuer&&new Asset(t.asset_code,t.asset_issuer).contractId(cfg.networkPassphrase)===cfg.tokens.blendUsdc);
    const min=BigInt(ledger._embedded.records[0].base_reserve_in_stroops)*BigInt(wallet.subentry_count+2+wallet.num_sponsoring-wallet.num_sponsored);
    const row=label=>p.locator(".overview-grid details .dash-line").filter({has:p.getByText(label,{exact:true})}).locator("strong").textContent();
    test(await row("XLM")===native.balance,"wallet XLM");
    test(await row("USDC trustline")===(stable?"Present":"Missing"),"Blend trustline");
    if(stable)test(await row("Blend USDC")===stable.balance,"wallet USDC");
    test(await row("Minimum XLM")===fixed(min),"sponsorship-adjusted minimum");
    const stroops=n=>BigInt(n.replace(".",""));
    test(await row("XLM above reserve")===fixed(stroops(native.balance)-min-stroops(native.selling_liabilities)),"spendable headroom");
    const state=await p.locator('[data-testid="gauge"]').first().getAttribute("data-state");
    test((!!d.xp&&!!d.up)===(state==="valid"||(!d.debt&&state==="missing")),"guard approval state "+state);
    if(d.health!==null)test(Math.abs(Number(await v("hf"))-Number(d.health)/1e7)<=0.010001,"HF within 0.01");
    const nav=async id=>{
      if(p.viewportSize().width<1171)await p.locator(".meter-menu").click();
      await p.locator('button[data-view="'+id+'"]:visible').first().click();
      await p.waitForURL("**/app?view="+id);
      await p.locator(".dash-main .dash-card,.dash-main [data-slot=card],.ky-stage").first().waitFor();
      await p.waitForTimeout(400);
    };
    async function blockedInputs(page,count){
      const tabs=p.locator(".dash-tabs button");
      test(await tabs.count()===count,page+" transaction tabs");
      for(const tab of await tabs.all()){
        await tab.click();
        const reason=await p.locator(".dash-warning[role=alert]").first().innerText();
        const name=page+" "+await tab.innerText();
        const button=p.locator(".dash-submit").first();
        test(await button.isDisabled()&&!!reason.trim(),name+" blocked · "+reason.slice(0,95));
        const input=p.locator(".dash-amount input").first();
        await input.fill("0.01");
        if(await button.isEnabled()){
          await previewAndCancel(button,name);
        }else{
          const refusal=await p.locator(".dash-warning[role=alert]").first().innerText();
          test(!!refusal.trim(),name+" review blocked · "+refusal.slice(0,100));
        }
        await input.fill("");
      }
    }
    async function previewAndCancel(button,label){
      await button.click();
      const dialog=p.getByRole("dialog");
      await dialog.waitFor();
      await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
      await dialog.waitFor({state:"hidden"});
      test(true,label+" preview dismissed without signing");
    }
    await nav("lend");
    await p.locator('[data-truth="collateral"]').waitFor();
    const col=await v("collateral"),debt=await v("debt");
    const xi=d.X.config.index,ui=d.U.config.index;
    const shares=BigInt(d.positions.collateral[xi]??0), loans=BigInt(d.positions.liabilities[ui]??0);
    test(col===fixed(d.col)||rates.some(r=>r.config.index===xi&&col===fixed(shares*r.data.b_rate/1000000000000n)),"exact supplied collateral at observed rate");
    test(debt===fixed(d.debt)||rates.some(r=>r.config.index===ui&&debt===fixed((loans*r.data.d_rate+999999999999n)/1000000000000n)),"exact accrued debt at observed rate");
    await shot("positions");
    if(!film)await blockedInputs("Blend",4);
    await p.locator(".position-tabs button").last().click();
    await p.locator(".drop-control").waitFor();
    await p.locator(".dash-main .dash-shortcut").first().waitFor();
    await shot("portfolio");
    if(await p.locator(".drop-control input").isEnabled()){
      const slider=p.locator(".drop-control input");
      await slider.focus();
      for(let n=0;n<6;n++) await slider.press("PageUp");
      if(film){
        for(let i=0;i<11;i++){
          await shot("move"+i); if(i<10)await slider.press("ArrowRight");
        }
      }
      await shot("drop");
    }
    await nav("vault");await shot("vault");
    if(!film)await blockedInputs("Vault",3);
    await nav("guard");await shot("protection");
    if(d.rule){
      if(!film){
        await p.getByRole("button",{name:"Preview repayment (read-only)"}).click();
        const result=p.locator(".dash-note").filter({hasText:/HealthyPosition|Simulated protect|Simulated: Refused|#11[0-9]{2}/}).first();
        await result.waitFor({timeout:45000});
        const response=await result.textContent();
        test(!!response,"read-only protector response "+(response.match(/#\d{4}/)?.[0]??"preview"));
      }
      const exact=x=>fixed(x).replace(/\.?0+$/,"");
      test(await p.locator("#trigger").inputValue()===exact(d.rule.params.trigger_hf_7),"signed trigger");
      test(await p.locator("#target").inputValue()===exact(d.rule.params.target_hf_7),"signed target");
      await p.locator(".dash-submit").first().click();
      await shot("limits");
      test(await p.locator("#cost").inputValue()===String(d.rule.params.max_cost_bps),"cost cap");
      test(await p.locator("#cooldown").inputValue()===String(d.rule.params.cooldown_ledgers),"cooldown");
      test(await p.locator("#daily").inputValue()===exact(d.rule.params.daily_cap),"signed daily limit");
      test(await p.locator("#per-action").inputValue()===exact(d.rule.params.max_repay_per_action),"signed repayment limit");
      if(!film){
        const button=p.locator(".dash-submit").first();
        if(await button.isEnabled())await previewAndCancel(button,"rule");
        else test(!!await p.locator(".dash-warning[role=alert]").first().innerText(),"rule edit blocked with reason");
        await previewAndCancel(p.getByRole("button",{name:/^(Pause|Resume)$/}),"pause or resume");
        await previewAndCancel(p.getByRole("button",{name:"Revoke",exact:true}),"revoke");
      }
    }
    await nav("oracle");await shot("oracle");
    if(d.xp&&d.up)for(const [key,item] of [["xlmPrice",d.xp],["usdcPrice",d.up]]){
      const price=Number((await v(key)).replace("$","")),raw=Number(item.p_min_14)/1e14;
      test(Math.abs(price-raw)*10000/raw<=Number(d.limits.max_dev_bps),key+" within configured band");
    }
    await nav("activity");await shot("activity");
    await nav("diagnostics");await shot("advanced");
    if(all)for(const light of [false,true]){
      if(light){
        await p.setViewportSize({width:1440,height:960});await p.locator(".dash-settings").click();await p.locator("[role=dialog] button.dash-line").first().click();
        await p.keyboard.press("Escape");await p.locator("html.light").waitFor();
      }
      for(const width of [1440,390]){
        await p.setViewportSize({width,height:width===390?844:960});
        const label=(light?"light":"dark")+"-"+width+"-";
        await p.goto(base);await p.locator(".ky-art img").evaluate(i=>i.decode());await shot(label+"home");
        await p.locator(".ky-start").click();await enterOverview();
        await p.locator('[data-truth="usdc"]').waitFor({timeout:60000});
        await p.waitForTimeout(1200);await shot(label+"overview");
        for(const id of ["lend","vault","guard","oracle","activity","diagnostics"]){
          await nav(id);await shot(label+id);
          if(id==="lend"){await p.locator(".position-tabs button").last().click();await p.locator(".drop-control").waitFor();await shot(label+"portfolio")}
        }
        if(width===390)await p.locator(".meter-menu").click();
        await p.locator(".side-end button:visible").click();await p.locator(".ky-stage").waitFor();await shot(label+"setup");
      }
    }
    let last=await (await fetch(keeper+"/api/status")).json();
    for(let n=0;n<12 && last.latestLedger<=status.latestLedger;n++) {
      await p.waitForTimeout(3000); last=await (await fetch(keeper+"/api/status")).json();
    }
    test(last.latestLedger>status.latestLedger && !last.executionEnabled,"keeper advances in dry run");
  }finally{if(problems.size)process.exitCode=1;console.log("Browser issues",JSON.stringify(Object.fromEntries(problems)));await browser.close()}
}
run().catch(e=>{console.error(e.name,String(e.message).replace(/[A-Z2-7]{24,}/g,"[redacted]").slice(0,210));process.exitCode=1});
