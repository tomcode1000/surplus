// Surplus demo keeper — lets any visitor run the whole liquidation on BNB Chain testnet:
//   POST /demo  ->  a fresh borrower deposits TSLAB and borrows mUSD, the price is drilled 60%,
//                   the auction opens, and two liquidator bots (Bob and Carol) submit encrypted bids.
//   After the 10-minute window the keeper closes the auction and tries to settle.
// Usage: node scripts/keeper.mjs   (listens on http://127.0.0.1:8787)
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
const GAS = 50_000_000n;
const WAD = 10n ** 18n;
const depFile = fs.readdirSync('docs/runs').filter((f) => f.endsWith('-deploy-venus.json')).sort().pop();
const dep = JSON.parse(fs.readFileSync(`docs/runs/${depFile}`, 'utf8'));
const C = { pool: dep.pool, auction: dep.auction, price: dep.priceSource, tslab: dep.collateral.address, musd: dep.debt.address };
const abi = (p) => JSON.parse(fs.readFileSync(`artifacts/contracts/${p}`, 'utf8')).abi;
const A = {
  pool: abi('LendingPool.sol/LendingPool.json'), auction: abi('LiquidationAuction.sol/LiquidationAuction.json'),
  erc20: abi('mocks/MockToken.sol/MockToken.json'), price: abi('VenusPriceSource.sol/VenusPriceSource.json'),
  tslab: parseAbi(['function faucet(uint256 amount)', 'function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function allowance(address,address) view returns (uint256)']),
};
const dave = privateKeyToAccount(env.BSC_TESTNET_PRIVATE_KEY);
const derive = (name) => privateKeyToAccount(keccak256(toHex(`surplus-${name}-${env.BSC_TESTNET_PRIVATE_KEY.slice(2, 18)}`)));
const bob = derive('demo-bob'), carol = derive('demo-carol');
const walletOf = (a) => createWalletClient({ account: a, chain: bscTestnet, transport });

async function send(account, address, abi_, functionName, args) {
  const h = await walletOf(account).writeContract({ address, abi: abi_, functionName, args, gasPrice: GAS });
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
        const bp = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [closed[7]] });
        const wp = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [closed[8]] });
        const h = await send(dave, C.auction, A.auction, 'settle', [id,
          { handles: bp.checkSignaturesArgs.handlesList, cleartext: bp.checkSignaturesArgs.abiEncodedCleartexts, proof: bp.checkSignaturesArgs.decryptionProof },
          { handles: wp.checkSignaturesArgs.handlesList, cleartext: wp.checkSignaturesArgs.abiEncodedCleartexts, proof: wp.checkSignaturesArgs.decryptionProof }]);
        console.log('settled auction', id.toString(), 'tx', h, 'borrower kept', Number(bp.clearValues[0]) / 1e18, 'mUSD');
        return true;
      } catch (e) { console.log('settle', id.toString(), 'attempt', k + 1, String(e.shortMessage || e.message).slice(0, 100)); await new Promise((r) => setTimeout(r, 20000)); }
    }
  } catch (e) { console.log('trySettle', String(e.message).slice(0, 120)); }
  return false;
}

let running = false;
let last = { state: 'idle', msg: '' };

async function runDemo() {
  if (running) return last;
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
      if (b < 60_000_000_000_000n) {
        const h = await walletOf(dave).sendTransaction({ to: bot.address, value: 60_000_000_000_000n - b, gasPrice: GAS });
        await publicClient.waitForTransactionReceipt({ hash: h });
        console.log('topped up bot', bot.address.slice(0, 10), 'to 0.00006 tBNB');
      }
    }
    for (const [bot, giveBack] of [[bob, 40n], [carol, 70n]]) {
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
          const { encryptedValues, inputProof } = await client.encryptValues({ values: [{ type: 'euint128', value: giveBack * WAD }], contractAddress: C.auction, userAddress: bot.address });
          bh = await send(bot, C.auction, A.auction, 'submitBid', [id, encryptedValues[0], inputProof]);
        } catch (e) { lastErr = e; console.log('bid attempt', attempt, 'failed:', String(e.shortMessage || e.message).slice(0, 160)); await new Promise((r) => setTimeout(r, 3000)); }
      }
      if (!bh) throw lastErr;
      txs[`bid_${giveBack}`] = bh;
      last = { ...last, msg: `sealed bid from a bot (${giveBack} mUSD give-back) — encrypted`, txs };
      console.log(last.msg);
    }
    // wait until the chain's latest block timestamp is past the deadline, then close
    for (;;) {
      const block = await publicClient.getBlock();
      if (BigInt(block.timestamp) >= a[3]) break;
      await new Promise((r) => setTimeout(r, 5000));
    }
    txs.close = await send(dave, C.auction, A.auction, 'close', [id]);
    last = { ...last, state: 'closed', msg: `auction #${id} closed — only the winner is revealed`, txs };
    console.log(last.msg);
    // settle: public decrypt the winner handles (retry a few times)
    try {
      const closed = await read(C.auction, A.auction, 'getAuction', [id]);
      for (let i = 0; i < 5; i++) {
        try {
          const bp = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [closed[7]] });
          const wp = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [closed[8]] });
          txs.settle = await send(dave, C.auction, A.auction, 'settle', [id,
            { handles: bp.checkSignaturesArgs.handlesList, cleartext: bp.checkSignaturesArgs.abiEncodedCleartexts, proof: bp.checkSignaturesArgs.decryptionProof },
            { handles: wp.checkSignaturesArgs.handlesList, cleartext: wp.checkSignaturesArgs.abiEncodedCleartexts, proof: wp.checkSignaturesArgs.decryptionProof }]);
          last = { ...last, state: 'settled', msg: `auction #${id} settled — the borrower kept ${Number(bp.clearValues[0]) / 1e18} mUSD`, txs };
          // the losing bot takes its locked deposit back
          for (const bot of [bob, carol]) {
            try {
              if ((await read(C.auction, A.auction, 'deposits', [id, bot.address])) > 0n) txs[`withdraw_${bot.address.slice(2, 8)}`] = await send(bot, C.auction, A.auction, 'withdrawDeposit', [id]);
            } catch (e) { console.log('withdrawDeposit', String(e.shortMessage || e.message).slice(0, 100)); }
          }
          break;
        } catch (e) { await new Promise((r) => setTimeout(r, 20_000)); }
      }
    } catch (e) { console.error('settle', e.message); }
  } catch (e) {
    console.error(e);
    last = { state: 'error', msg: String(e.shortMessage || e.message || e).slice(0, 200), txs };
  } finally { running = false; }
  return last;
}

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.url === '/demo' && req.method === 'POST') {
    runDemo();
    res.writeHead(202, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, ...last }));
    return;
  }
  if (req.url === '/status') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ fhevmReady, ...last })); return; }
  res.writeHead(404); res.end('not found');
}).listen(8787, '127.0.0.1', () => console.log('keeper on http://127.0.0.1:8787'));
