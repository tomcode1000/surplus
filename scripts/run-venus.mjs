// The live Surplus run on BNB Smart Chain testnet, against Venus's testnet TSLAB token and Venus's oracle.
// dave supplies mUSD -> alice deposits TSLAB, borrows -> Venus price is drilled to 60% ($400 -> $240, a 40% fall) ->
// auction opens -> two encrypted bids -> close reveals only the winner -> settle -> alice keeps the surplus.
// Usage: node scripts/run-venus.mjs   (reads the latest docs/runs/*-deploy-venus.json for addresses)
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http, fallback, keccak256, toHex, parseUnits, parseAbi } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fhevmBscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';

const env = Object.fromEntries(
  fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
// Fallback transport with retries: the public BSC testnet RPCs rate-limit (429).
const transport = fallback(
  [
    http('https://97.rpc.thirdweb.com', { timeout: 30_000 }),
    http('https://bsc-testnet-rpc.publicnode.com', { timeout: 30_000 }),
  ],
  { retryCount: 6, retryDelay: 1500 },
);
const publicClient = createPublicClient({ chain: bscTestnet, transport });
const GASSPRICE = 50_000_000n; // 0.05 gwei, the minimum the network accepts
const WAD = 10n ** 18n;
const TSLAB = '0x10d63B1203E5A0719AbbE927C8BFc87135b2F129';

const deployFile = fs.readdirSync('docs/runs').filter((f) => f.endsWith('-deploy-venus.json')).sort().pop();
const dep = JSON.parse(fs.readFileSync(`docs/runs/${deployFile}`, 'utf8'));
const ADDR = { tslab: TSLAB, mUSD: dep.debt.address, priceSource: dep.priceSource, pool: dep.pool, auction: dep.auction };
console.log('deployment:', deployFile, ADDR);

const abi = (p) => JSON.parse(fs.readFileSync(`artifacts/contracts/${p}`, 'utf8')).abi;
const ABIS = {
  erc20: abi('mocks/MockToken.sol/MockToken.json'),
  tslab: parseAbi(['function faucet(uint256 amount)', 'function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function allowance(address,address) view returns (uint256)', 'function decimals() view returns (uint8)']),
  priceSource: abi('VenusPriceSource.sol/VenusPriceSource.json'),
  pool: abi('LendingPool.sol/LendingPool.json'),
  auction: abi('LiquidationAuction.sol/LiquidationAuction.json'),
};

const dave = privateKeyToAccount(env.BSC_TESTNET_PRIVATE_KEY);
const derive = (name) => privateKeyToAccount(keccak256(toHex(`surplus-demo-${name}-${env.BSC_TESTNET_PRIVATE_KEY.slice(2, 18)}`)));
const alice = derive('alice');
const bob = derive('bob');
const carol = derive('carol');
const walletOf = (account) => createWalletClient({ account, chain: bscTestnet, transport });

const run = { date: new Date().toISOString(), network: 'bsc-testnet', chainId: 97, deployment: dep, actors: {}, txs: [], steps: [] };
const log = (msg) => { console.log(msg); run.steps.push(msg); };

async function send(account, address, abi_, functionName, args, label) {
  const wallet = walletOf(account);
  const hash = await wallet.writeContract({ address, abi: abi_, functionName, args, gasPrice: GASSPRICE });
  let r;
    for (let attempt = 0; ; attempt++) {
      try { r = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 }); break; }
      catch (e) { if (attempt >= 6) throw e; await new Promise((res) => setTimeout(res, 3000 * (attempt + 1))); }
    }
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  run.txs.push({ label, hash, block: Number(r.blockNumber), gasUsed: r.gasUsed.toString(), status: r.status });
  log(`${label}: ${hash}`);
  return r;
}
const read = (address, abi_, functionName, args = []) => publicClient.readContract({ address, abi: abi_, functionName, args });
const balOf = (a) => publicClient.getBalance({ address: a.address });

run.actors = { dave: dave.address, alice: alice.address, bob: bob.address, carol: carol.address };
log(`deployer ${dave.address} balance ${Number(await balOf(dave)) / 1e18} tBNB`);

// Warm up the FHEVM client FIRST (it fetches the FHE key and CRS, which can take minutes on a first run).
if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
const sepoliaClient = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 20_000 }) });
const fhevm = createFhevmClient({ publicClient, chain: fhevmBscTestnet, options: { keyVerification: { chain: fhevmSepolia, client: sepoliaClient } } });
const tWarm = Date.now();
await fhevm.ready;
log(`fhevm client ready after ${((Date.now() - tWarm) / 1000).toFixed(1)}s`);

// 0. Fund the demo actors (gas only).
for (const [name, acct] of [['alice', alice], ['bob', bob], ['carol', carol]]) {
  const b = await balOf(acct);
  if (b < 6n * 10n ** 13n) {
    const hash = await walletOf(dave).sendTransaction({ to: acct.address, value: 6n * 10n ** 13n - b, gasPrice: GASSPRICE });
    await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    run.txs.push({ label: `fund ${name} up to 0.00006 tBNB`, hash });
    log(`fund ${name}: ${hash}`);
  }
}

// Reset the demo drill to 100% so the run starts at Venus's real testnet price ($400).
if ((await read(ADDR.priceSource, ABIS.priceSource, 'drillBps')) !== 10000n) {
  await send(dave, ADDR.priceSource, ABIS.priceSource, 'setDrillBps', [10000n], 'reset drill to 100% (Venus price $400)');
}

// 1. Dave supplies 10,000 mUSD of liquidity.
if ((await read(ADDR.pool, ABIS.pool, 'suppliedOf', [dave.address])) === 0n) {
  if ((await read(ADDR.mUSD, ABIS.erc20, 'balanceOf', [dave.address])) < parseUnits('10000', 18)) {
    await send(dave, ADDR.mUSD, ABIS.erc20, 'mint', [dave.address, parseUnits('10000', 18)], 'dave mints 10,000 mUSD');
  }
  if ((await read(ADDR.mUSD, ABIS.erc20, 'allowance', [dave.address, ADDR.pool])) < parseUnits('10000', 18)) {
    await send(dave, ADDR.mUSD, ABIS.erc20, 'approve', [ADDR.pool, parseUnits('10000', 18)], 'dave approves pool');
  }
  await send(dave, ADDR.pool, ABIS.pool, 'depositSupply', [parseUnits('10000', 18)], 'dave supplies 10,000 mUSD');
}

// 2. Alice takes TSLAB from Venus's faucet, deposits 10 TSLAB ($4,000) and borrows 2,000 mUSD.
if ((await read(ADDR.pool, ABIS.pool, 'collateralOf', [alice.address])) === 0n) {
  if ((await read(TSLAB, ABIS.tslab, 'balanceOf', [alice.address])) < 10n * WAD) {
    await send(alice, TSLAB, ABIS.tslab, 'faucet', [10n * WAD], 'alice takes 10 TSLAB from Venus faucet');
  }
  if ((await read(TSLAB, ABIS.tslab, 'allowance', [alice.address, ADDR.pool])) < 10n * WAD) {
    await send(alice, TSLAB, ABIS.tslab, 'approve', [ADDR.pool, 10n * WAD], 'alice approves pool');
  }
  await send(alice, ADDR.pool, ABIS.pool, 'depositCollateral', [10n * WAD], 'alice deposits 10 TSLAB collateral');
}
if ((await read(ADDR.pool, ABIS.pool, 'debtOf', [alice.address])) === 0n) {
  await send(alice, ADDR.pool, ABIS.pool, 'borrow', [parseUnits('2000', 18)], 'alice borrows 2,000 mUSD');
}
const priceBefore = await read(ADDR.priceSource, ABIS.priceSource, 'price');
const healthBefore = await read(ADDR.pool, ABIS.pool, 'healthFactor', [alice.address]);
log(`price ${Number(priceBefore) / 1e18} mUSD per TSLAB, health factor ${healthBefore}`);

// 3. Demo drill: the Venus price is scaled to 60% ($400 -> $240). Alice's loan is now liquidatable.
if ((await read(ADDR.priceSource, ABIS.priceSource, 'drillBps')) !== 6000n) {
  await send(dave, ADDR.priceSource, ABIS.priceSource, 'setDrillBps', [6000n], 'price drill to 60% ($400 -> $240, a 40% fall)');
}
const priceAfter = await read(ADDR.priceSource, ABIS.priceSource, 'price');
const healthAfter = await read(ADDR.pool, ABIS.pool, 'healthFactor', [alice.address]);
log(`price ${Number(priceAfter) / 1e18} mUSD per TSLAB, health factor ${healthAfter}`);
if (process.env.STOP_AFTER === 'prep') { console.log('STOP_AFTER=prep'); process.exit(0); }

// 4. Open the sealed-bid auction (first cancelling any previous bidless, expired auction).
let activeId = await read(ADDR.pool, ABIS.pool, 'activeAuction', [alice.address]);
if (activeId !== 0n) {
  const prev = await read(ADDR.auction, ABIS.auction, 'getAuction', [activeId]);
  if (!prev[6] && !prev[5] && BigInt(Math.floor(Date.now() / 1000)) >= prev[3]) {
    await send(dave, ADDR.auction, ABIS.auction, 'cancelExpired', [activeId], 'cancelExpired(previous bidless auction)');
    activeId = 0n;
  }
}
if (activeId === 0n) {
  await send(dave, ADDR.pool, ABIS.pool, 'openAuction', [alice.address], 'openAuction(alice)');
}
const id = await read(ADDR.pool, ABIS.pool, 'activeAuction', [alice.address]);
const opened = await read(ADDR.auction, ABIS.auction, 'getAuction', [id]);
log(`auction ${id}: repay ${opened[1]}, maxGiveBack ${opened[2]}, deadline ${opened[3]}`);

// 5. Two liquidators submit encrypted bids. Nobody can read them.
for (const [name, acct] of [['bob', bob], ['carol', carol]]) {
  // each bid locks the auction's repay amount (50% of the debt, plus accrued interest: a little over 1,000 mUSD)
  const need = opened[1];
  if ((await read(ADDR.mUSD, ABIS.erc20, 'balanceOf', [acct.address])) < need) {
    await send(acct, ADDR.mUSD, ABIS.erc20, 'mint', [acct.address, parseUnits('2000', 18)], `${name} mints 2,000 mUSD`);
  }
  if ((await read(ADDR.mUSD, ABIS.erc20, 'allowance', [acct.address, ADDR.auction])) < need) {
    await send(acct, ADDR.mUSD, ABIS.erc20, 'approve', [ADDR.auction, need * 2n], `${name} approves the auction (each bid locks the repay amount)`);
  }
}
async function bid(account, giveBack, label) {
  const { encryptedValues, inputProof } = await fhevm.encryptValues({
    values: [{ type: 'euint128', value: giveBack }],
    contractAddress: ADDR.auction,
    userAddress: account.address,
  });
  await send(account, ADDR.auction, ABIS.auction, 'submitBid', [id, encryptedValues[0], inputProof], label);
}
await bid(bob, parseUnits('40', 18), 'bob submits sealed bid (encrypted)');
await bid(carol, parseUnits('70', 18), 'carol submits sealed bid (encrypted)');

// 6. Wait for the bidding window, close, and reveal ONLY the winner.
const wait = Number(opened[3]) - Math.floor(Date.now() / 1000) + 5;
if (wait > 0) { log(`waiting ${wait}s for the bidding window to close`); await new Promise((r) => setTimeout(r, wait * 1000)); }
await send(dave, ADDR.auction, ABIS.auction, 'close', [id], 'close(auction) - only the winner becomes public');
const closed = await read(ADDR.auction, ABIS.auction, 'getAuction', [id]);
const bidHandle = closed[7];
const bidderHandle = closed[8];
log(`publicly decryptable handles: bestBid ${bidHandle}, bestBidder ${bidderHandle}`);
const bidProof = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [bidHandle] });
const bidderProof = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [bidderHandle] });
log(`revealed: winning bid ${bidProof.clearValues[0]}, winner ${bidderProof.clearValues[0]}`);

// 7. Settle: the winner repays the debt, the borrower gets the surplus.
await send(dave, ADDR.auction, ABIS.auction, 'settle', [
  id,
  { handles: bidProof.checkSignaturesArgs.handlesList, cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidProof.checkSignaturesArgs.decryptionProof },
  { handles: bidderProof.checkSignaturesArgs.handlesList, cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidderProof.checkSignaturesArgs.decryptionProof },
], 'settle(auction)');

// 8. The losing bidder takes its locked deposit back (the winner's paid the debt).
for (const [name, acct] of [['bob', bob], ['carol', carol]]) {
  if ((await read(ADDR.auction, ABIS.auction, 'deposits', [id, acct.address])) > 0n) {
    await send(acct, ADDR.auction, ABIS.auction, 'withdrawDeposit', [id], `${name} takes its deposit back (lost the auction)`);
  }
}

const settled = await read(ADDR.auction, ABIS.auction, 'getAuction', [id]);
run.result = {
  auctionId: Number(id),
  priceBefore: priceBefore.toString(),
  priceAfter: priceAfter.toString(),
  healthBefore: healthBefore.toString(),
  healthAfter: healthAfter.toString(),
  repayAmount: opened[1].toString(),
  maxGiveBack: opened[2].toString(),
  winner: settled[9],
  winningBid: settled[10].toString(),
  aliceDebtAfter: (await read(ADDR.pool, ABIS.pool, 'debtOf', [alice.address])).toString(),
  aliceCollateralAfter: (await read(TSLAB, ABIS.tslab, 'balanceOf', [alice.address])).toString(),
  carolCollateralAfter: (await read(TSLAB, ABIS.tslab, 'balanceOf', [carol.address])).toString(),
};
log(`result: winner ${run.result.winner}, winning bid ${run.result.winningBid}, alice TSLAB after ${run.result.aliceCollateralAfter}`);
fs.writeFileSync(`docs/runs/${new Date().toISOString().slice(0, 10)}-run-venus.json`, JSON.stringify(run, null, 2));
console.log('saved run');
