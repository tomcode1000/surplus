// Surplus demo keeper — lets any visitor run the whole liquidation on BNB Chain testnet:
//   POST /demo  ->  a fresh borrower deposits TSLAB and borrows mUSD, the price is drilled 60%,
//                   the auction opens, and two liquidator bots (Bob and Carol) submit encrypted bids, each
//                   escrowing the bonus in Zama's confidential cUSDC.
//   After the 10-minute window the keeper closes the auction (only the winner's address is revealed), settles,
//   and decrypts the borrower's encrypted cUSDC give-back with the borrower's own (demo) key.
// Usage: node scripts/keeper.mjs   (listens on http://127.0.0.1:8787, or KEEPER_PORT from .env)
import http from 'node:http';
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http as vhttp, fallback, keccak256, toHex, parseUnits, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fhevmBscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';

const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const transport = fallback([vhttp('https://97.rpc.thirdweb.com', { timeout: 30_000 }), vhttp('https://bsc-testnet-rpc.publicnode.com', { timeout: 30_000 })], { retryCount: 6, retryDelay: 1500 });
const publicClient = createPublicClient({ chain: bscTestnet, transport });
const PORT = Number(env.KEEPER_PORT || 8787);
const GAS = 50_000_000n;
const WAD = 10n ** 18n;
const depFile = fs.readdirSync('docs/runs').filter((f) => f.endsWith('-deploy-venus.json')).sort().pop();
const dep = JSON.parse(fs.readFileSync(`docs/runs/${depFile}`, 'utf8'));
const C = { pool: dep.pool, auction: dep.auction, price: dep.priceSource, tslab: dep.collateral.address, musd: dep.debt.address, cusdc: dep.giveBackToken.address, usdc: dep.giveBackToken.underlying };
const abi = (p) => JSON.parse(fs.readFileSync(`artifacts/contracts/${p}`, 'utf8')).abi;
const A = {
  pool: abi('LendingPool.sol/LendingPool.json'), auction: abi('LiquidationAuction.sol/LiquidationAuction.json'),
  usdc: parseAbi(['function mint(address to, uint256 amount)', 'function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)']),
  cusdc: parseAbi(['function wrap(address to, uint256 amount)', 'function setOperator(address operator, uint48 until)', 'function isOperator(address holder, address spender) view returns (bool)']),
  erc20: abi('mocks/MockToken.sol/MockToken.json'), price: abi('VenusPriceSource.sol/VenusPriceSource.json'),
  tslab: parseAbi(['function faucet(uint256 amount)', 'function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function allowance(address,address) view returns (uint256)']),
};
const dave = privateKeyToAccount(env.BSC_TESTNET_PRIVATE_KEY);
const derive = (name) => privateKeyToAccount(keccak256(toHex(`surplus-${name}-${env.BSC_TESTNET_PRIVATE_KEY.slice(2, 18)}`)));
const bob = derive('demo-bob'), carol = derive('demo-carol');
const walletOf = (a) => createWalletClient({ account: a, chain: bscTestnet, transport });

// Public RPCs sometimes fail to create a transaction (a lagging node returns a stale nonce, or times out).
// Those are retried; a contract revert is not.
async function send(account, address, abi_, functionName, args) {
  let h;
  for (let attempt = 1; ; attempt++) {
    try { h = await walletOf(account).writeContract({ address, abi: abi_, functionName, args, gasPrice: GAS }); break; }
    catch (e) {
      const reverted = e.walk?.((x) => x?.name === 'ContractFunctionRevertedError');
      console.error(`${functionName} attempt ${attempt}:`, e.shortMessage || e.message, e.details || '');
      if (reverted || attempt >= 4) throw e;
      await new Promise((r) => setTimeout(r, 4000 * attempt));
    }
  }
  const r = await publicClient.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
  if (r.status !== 'success') throw new Error(`${functionName} reverted: ${h}`);
  return h;
}
const read = (address, abi_, functionName, args = []) => publicClient.readContract({ address, abi: abi_, functionName, args });

// Warm the FHEVM SDK once at start (CRS download takes minutes on a slow link).
if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
const sep = createPublicClient({ chain: sepolia, transport: vhttp('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 20_000 }) });
const newFhevm = () => createFhevmClient({ publicClient, chain: fhevmBscTestnet, options: { keyVerification: { chain: fhevmSepolia, client: sep } } });
let fhevm = newFhevm();
let fhevmReady = false;
fhevm.ready.then(() => { fhevmReady = true; console.log('fhevm ready'); }).catch((e) => console.error('fhevm ready failed', e.message));

// Cancel any expired, bidless auctions so their borrowers are freed.
async function cleanupExpired() {
  const count = Number(await read(C.auction, A.auction, 'auctionCount'));
  for (let i = 1; i <= count; i++) {
    const a = await read(C.auction, A.auction, 'getAuction', [BigInt(i)]);
    const expired = Math.floor(Date.now() / 1000) >= Number(a[3]);
    if (!a[4] && !a[5] && !a[6] && expired) {
      try { await send(dave, C.auction, A.auction, 'cancelExpired', [BigInt(i)]); console.log('cancelled expired auction', i); } catch (e) { console.log('cancel', i, e.shortMessage); }
    } else if (!a[4] && !a[5] && a[6] && expired) {
      // expired with bids: close it, then try to settle
      try {
        await send(dave, C.auction, A.auction, 'close', [BigInt(i)]);
        console.log('closed expired auction with bids', i);
        await trySettle(BigInt(i));
      } catch (e) { console.log('close', i, e.shortMessage); }
    } else if (a[4] && !a[5]) {
      await trySettle(BigInt(i));
    }
  }
}

async function trySettle(id) {
  try {
    if (!fhevmReady) { await fhevm.ready; fhevmReady = true; }
    const closed = await read(C.auction, A.auction, 'getAuction', [id]);
    for (let k = 0; k < 5; k++) {
      try {
        // only the winner's address is publicly decryptable; the winning amount stays encrypted
        const wp = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [closed[8]] });
        const h = await send(dave, C.auction, A.auction, 'settle', [id,
          { handles: wp.checkSignaturesArgs.handlesList, cleartext: wp.checkSignaturesArgs.abiEncodedCleartexts, proof: wp.checkSignaturesArgs.decryptionProof }]);
        console.log('settled auction', id.toString(), 'tx', h, '(give-back paid in encrypted cUSDC)');
        return h;
      } catch (e) { console.log('settle', id.toString(), 'attempt', k + 1, String(e.shortMessage || e.message).slice(0, 100)); await new Promise((r) => setTimeout(r, 20000)); }
    }
  } catch (e) { console.log('trySettle', String(e.message).slice(0, 120)); }
  return false;
}

let running = false;
const MAX_RUNS_PER_DAY = Number(env.KEEPER_MAX_RUNS_PER_DAY || 20);
let runsToday = { day: '', n: 0 };
// A public button spends the demo wallet's testnet gas: cap the runs per UTC day.
function overLimit() {
  const day = new Date().toISOString().slice(0, 10);
  if (runsToday.day !== day) runsToday = { day, n: 0 };
  return runsToday.n >= MAX_RUNS_PER_DAY;
}
let last = { state: 'idle', msg: '' };

async function runDemo() {
  if (running) return last;
  if (overLimit()) return last;
  runsToday.n++;
  running = true;
  const txs = {};
  try {
    await cleanupExpired();
    const n = Number(await read(C.auction, A.auction, 'auctionCount')) + 1;
    const borrower = derive(`demo-borrower-${n}-${Date.now()}`);
    last = { state: 'working', msg: `auction #${n}: funding borrower…`, txs };
    console.log(last.msg);
    // fund borrower gas
    let h = await walletOf(dave).sendTransaction({ to: borrower.address, value: 3_000_000_000_000_000n, gasPrice: GAS });
    await publicClient.waitForTransactionReceipt({ hash: h });
    txs.fund = h;
    // borrower: TSLAB faucet -> approve -> deposit 10 TSLAB -> borrow 2,000 mUSD
    // (at the full Venus price $400: 10 TSLAB = $4,000, 60% LTV = $2,400 max borrow)
    if ((await read(C.price, A.price, 'drillBps')) !== 10000n) txs.resetDrill = await send(dave, C.price, A.price, 'setDrillBps', [10000n]);
    txs.faucet = await send(borrower, C.tslab, A.tslab, 'faucet', [10n * WAD]);
    txs.approveTslab = await send(borrower, C.tslab, A.tslab, 'approve', [C.pool, 10n * WAD]);
    txs.deposit = await send(borrower, C.pool, A.pool, 'depositCollateral', [10n * WAD]);
    txs.borrow = await send(borrower, C.pool, A.pool, 'borrow', [parseUnits('2000', 18)]);
    // drill the price to 60% of Venus's ($400 -> $240, a 40% fall) -> health 0.84 -> liquidatable
    txs.drill = await send(dave, C.price, A.price, 'setDrillBps', [6000n]);
    const health = await read(C.pool, A.pool, 'healthFactor', [borrower.address]);
    txs.open = await send(dave, C.pool, A.pool, 'openAuction', [borrower.address]);
    const id = await read(C.pool, A.pool, 'activeAuction', [borrower.address]);
    const a = await read(C.auction, A.auction, 'getAuction', [id]);
    last = { state: 'bidding', msg: `auction #${id} open — bots are submitting encrypted bids`, auctionId: Number(id), borrower: borrower.address, deadline: Number(a[3]), health: health.toString(), txs };
    console.log(last.msg);
    // bots: gas top-up (a submitBid costs ~415k gas), mUSD + approve, then encrypted bids
    for (const bot of [bob, carol]) {
      const b = await publicClient.getBalance({ address: bot.address });
      if (b < 300_000_000_000_000n) {
        const h = await walletOf(dave).sendTransaction({ to: bot.address, value: 300_000_000_000_000n - b, gasPrice: GAS });
        await publicClient.waitForTransactionReceipt({ hash: h });
        console.log('topped up bot', bot.address.slice(0, 10), 'to 0.0003 tBNB');
      }
      // the give-back escrow: wrap test USDC into Zama's cUSDC and let the auction move it
      if (!(await read(C.cusdc, A.cusdc, 'isOperator', [bot.address, C.auction]))) {
        const amt = parseUnits('2000', 6);
        await send(bot, C.usdc, A.usdc, 'mint', [bot.address, amt]);
        await send(bot, C.usdc, A.usdc, 'approve', [C.cusdc, amt]);
        await send(bot, C.cusdc, A.cusdc, 'wrap', [bot.address, amt]);
        await send(bot, C.cusdc, A.cusdc, 'setOperator', [C.auction, 2 ** 47]);
        console.log('bot', bot.address.slice(0, 10), 'holds cUSDC and approved the auction');
      }
    }
    // The bots' amounts live only in this process: the public status names bids by number, never by amount.
    for (const [n, [bot, giveBack]] of [[bob, 40n], [carol, 70n]].entries()) {
      // each bid locks the auction's repay amount (a little over 1,000 mUSD once interest accrues)
      const need = a[1];
      if ((await read(C.musd, A.erc20, 'balanceOf', [bot.address])) < need) await send(bot, C.musd, A.erc20, 'mint', [bot.address, parseUnits('2000', 18)]);
      // each bid locks the repay amount in the auction; the winner's deposit pays the debt
      if ((await read(C.musd, A.erc20, 'allowance', [bot.address, C.auction])) < need) await send(bot, C.musd, A.erc20, 'approve', [C.auction, need * 2n]);
      if (!fhevmReady) { last = { ...last, msg: 'waiting for the FHEVM client (first run downloads the key)…' }; await fhevm.ready; fhevmReady = true; }
      let bh = null, lastErr = null;
      for (let attempt = 1; attempt <= 3 && !bh; attempt++) {
        try {
          const client = attempt === 1 ? fhevm : newFhevm(); // a fresh client reuses the cached key
          await client.ready;
          const { encryptedValues, inputProof } = await client.encryptValues({ values: [{ type: 'euint64', value: giveBack * 1_000_000n }], contractAddress: C.auction, userAddress: bot.address });
          bh = await send(bot, C.auction, A.auction, 'submitBid', [id, encryptedValues[0], inputProof]);
        } catch (e) { lastErr = e; console.log('bid attempt', attempt, 'failed:', String(e.shortMessage || e.message).slice(0, 160)); await new Promise((r) => setTimeout(r, 3000)); }
      }
      if (!bh) throw lastErr;
      txs[`bid_${n + 1}`] = bh;
      last = { ...last, msg: `sealed bid ${n + 1} of 2 sent — encrypted before it left the bot; its amount is never published`, txs };
      console.log(last.msg);
    }
    // wait until the chain's latest block timestamp is past the deadline, then close
    for (;;) {
      const block = await publicClient.getBlock();
      if (BigInt(block.timestamp) >= a[3]) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
    txs.close = await send(dave, C.auction, A.auction, 'close', [id]);
    last = { ...last, state: 'closed', msg: `auction #${id} closed — only the winner's address is revealed`, txs };
    console.log(last.msg);
    // settle: public decrypt the winner handles (retry a few times)
    try {
      const settleTx = await trySettle(id);
      if (settleTx) {
        txs.settle = settleTx;
        last = { ...last, state: 'settled', msg: `auction #${id} settled — the borrower was paid in encrypted cUSDC; decrypting with the borrower's key…`, txs };
        // everyone takes back what is still locked (bob: deposit + escrow; carol: unpaid escrow)
        for (const bot of [bob, carol]) {
          try {
            if ((await read(C.auction, A.auction, 'deposits', [id, bot.address])) > 0n || (await read(C.auction, A.auction, 'hasEscrow', [id, bot.address]))) {
              txs[`withdraw_${bot.address.slice(2, 8)}`] = await send(bot, C.auction, A.auction, 'withdrawDeposit', [id]);
            }
          } catch (e) { console.log('withdrawDeposit', String(e.shortMessage || e.message).slice(0, 100)); }
        }
        // the borrower decrypts the give-back with its own key (the keeper holds this demo borrower's key)
        try {
          const handle = (await read(C.auction, A.auction, 'getAuction', [id]))[10];
          const transportKeyPair = await fhevm.generateTransportKeyPair();
          const signedPermit = await fhevm.signDecryptionPermit({ contractAddresses: [C.auction], startTimestamp: Number((await publicClient.getBlock()).timestamp) - 120, durationSeconds: 86_400, signerAddress: borrower.address, signer: borrower, transportKeyPair });
          const [v] = await fhevm.decryptValues({ encryptedValues: [handle], contractAddress: C.auction, transportKeyPair, signedPermit });
          last = { ...last, msg: `auction #${id} settled — the borrower decrypted its give-back: ${Number(v.value) / 1e6} cUSDC (encrypted on chain; only the borrower and the winner can read it)`, giveBack: Number(v.value) / 1e6, txs };
        } catch (e) { console.log('borrower decrypt', String(e.shortMessage || e.message).slice(0, 120)); }
      }
    } catch (e) { console.error('settle', e.message); }
  } catch (e) {
    console.error(e);
    // The details stay in the server log; the public status says only where the run stopped.
    const step = Object.keys(txs).pop() || 'the start';
    last = { state: 'error', msg: `the run stopped after ${step} (a testnet RPC or relayer error). Press Run the demo to start a new one.`, txs };
  } finally { running = false; }
  return last;
}

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.url === '/demo' && req.method === 'POST') {
    if (!running && overLimit()) {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, state: 'limit', msg: `Daily demo limit reached (${MAX_RUNS_PER_DAY} runs). The last run stays on the Auction and Verify pages.` }));
      return;
    }
    runDemo();
    res.writeHead(202, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, ...last }));
    return;
  }
  if (req.url === '/status') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ fhevmReady, ...last })); return; }
  res.writeHead(404); res.end('not found');
}).listen(PORT, '127.0.0.1', () => console.log(`keeper on http://127.0.0.1:${PORT}`));
