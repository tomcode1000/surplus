// The live Surplus run on BNB Smart Chain testnet (chain 97).
// Supplier -> Alice borrows -> price drops -> auction opens -> two encrypted bids ->
// close (only the winner is revealed) -> settle -> Alice keeps the surplus.
// Usage: node scripts/run-demo.mjs
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http, keccak256, toHex, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fhevmBscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';

const env = Object.fromEntries(
  fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const transport = http(env.BSC_TESTNET_RPC_URL);
const publicClient = createPublicClient({ chain: bscTestnet, transport });
const GASSPRICE = 50_000_000n; // 0.05 gwei, the minimum the network accepts
const WAD = 10n ** 18n;

const ADDR = {
  mBNB: '0xe9D4FCa73fD4440bcF6537A85D91275DaB9D454D',
  mUSD: '0x10e52AE1548EC0603391f1154747dEC036c8C1F1',
  oracle: '0xEd3c4b617910d56042195fE15cBE11eDfc6276B1',
  pool: '0xa81e9b03ae55eb6cdb31c321b52a0b74256b9531',
  auction: '0xA19d92dfe9Bd883Fc28B2f176fe30a431Bd105d1',
};
const abi = (p) => JSON.parse(fs.readFileSync(`artifacts/contracts/${p}`, 'utf8')).abi;
const ABIS = {
  token: abi('mocks/MockToken.sol/MockToken.json'),
  oracle: abi('mocks/MockOracle.sol/MockOracle.json'),
  pool: abi('LendingPool.sol/LendingPool.json'),
  auction: abi('LiquidationAuction.sol/LiquidationAuction.json'),
};

const dave = privateKeyToAccount(env.BSC_TESTNET_PRIVATE_KEY);
const derive = (name) => privateKeyToAccount(keccak256(toHex(`surplus-demo-${name}-${env.BSC_TESTNET_PRIVATE_KEY.slice(2, 18)}`)));
const alice = derive('alice');
const bob = derive('bob');
const carol = derive('carol');

const walletOf = (account) => createWalletClient({ account, chain: bscTestnet, transport });
const run = { date: new Date().toISOString(), network: 'bsc-testnet', chainId: 97, actors: {}, txs: [], steps: [] };
const log = (msg) => { console.log(msg); run.steps.push(msg); };

async function send(account, address, abi_, functionName, args, label) {
  const wallet = walletOf(account);
  const hash = await wallet.writeContract({ address, abi: abi_, functionName, args, gasPrice: GASSPRICE });
  const r = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (r.status !== 'success') throw new Error(`${label} reverted: ${hash}`);
  run.txs.push({ label, hash, block: Number(r.blockNumber), gasUsed: r.gasUsed.toString(), status: r.status });
  log(`${label}: ${hash}`);
  return r;
}
const read = (address, abi_, functionName, args = []) => publicClient.readContract({ address, abi: abi_, functionName, args });

const bal = async (a) => publicClient.getBalance({ address: a.address });
log(`deployer ${dave.address} balance ${Number(await bal(dave)) / 1e18} tBNB`);
run.actors = { dave: dave.address, alice: alice.address, bob: bob.address, carol: carol.address };

// 0. Fund the demo actors from the deployer (small amounts, gas only).
for (const [name, acct] of [['alice', alice], ['bob', bob], ['carol', carol]]) {
  const b = await bal(acct);
  if (b < 2n * 10n ** 13n) {
    const hash = await walletOf(dave).sendTransaction({ to: acct.address, value: 2n * 10n ** 13n, gasPrice: GASSPRICE });
    await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
    run.txs.push({ label: `fund ${name} 0.00002 tBNB`, hash });
    log(`fund ${name}: ${hash}`);
  }
}

// 1. Dave supplies 10,000 mUSD of liquidity (skipped if already done).
if ((await read(ADDR.pool, ABIS.pool, 'suppliedOf', [dave.address])) === 0n) {
  await send(dave, ADDR.mUSD, ABIS.token, 'mint', [dave.address, parseUnits('10000', 18)], 'dave mints 10,000 mUSD');
  await send(dave, ADDR.mUSD, ABIS.token, 'approve', [ADDR.pool, parseUnits('10000', 18)], 'dave approves pool');
  await send(dave, ADDR.pool, ABIS.pool, 'depositSupply', [parseUnits('10000', 18)], 'dave supplies 10,000 mUSD');
}

// 2. Alice deposits 10 mBNB (worth 1,000 mUSD) and borrows 500 mUSD (skipped if already done).
if ((await read(ADDR.pool, ABIS.pool, 'collateralOf', [alice.address])) === 0n) {
  if ((await read(ADDR.mBNB, ABIS.token, 'balanceOf', [alice.address])) < 10n * WAD) {
    await send(alice, ADDR.mBNB, ABIS.token, 'mint', [alice.address, 10n * WAD], 'alice mints 10 mBNB');
  }
  if ((await read(ADDR.mBNB, ABIS.token, 'allowance', [alice.address, ADDR.pool])) < 10n * WAD) {
    await send(alice, ADDR.mBNB, ABIS.token, 'approve', [ADDR.pool, 10n * WAD], 'alice approves pool');
  }
  await send(alice, ADDR.pool, ABIS.pool, 'depositCollateral', [10n * WAD], 'alice deposits 10 mBNB collateral');
}
if ((await read(ADDR.pool, ABIS.pool, 'debtOf', [alice.address])) === 0n) {
  await send(alice, ADDR.pool, ABIS.pool, 'borrow', [parseUnits('500', 18)], 'alice borrows 500 mUSD');
}
const healthBefore = await read(ADDR.pool, ABIS.pool, 'healthFactor', [alice.address]);
log(`health factor before the drop: ${healthBefore}`);

// 3. The price drops: 1 mBNB 100 -> 50 mUSD. Alice's loan is now liquidatable.
if ((await read(ADDR.oracle, ABIS.oracle, 'price')) !== 50n * WAD) {
  await send(dave, ADDR.oracle, ABIS.oracle, 'setPrice', [50n * WAD], 'oracle price 100 -> 50 mUSD per mBNB');
}
if (process.env.STOP_AFTER === 'prep') { console.log('STOP_AFTER=prep: stopping before the auction'); process.exit(0); }
const healthAfter = await read(ADDR.pool, ABIS.pool, 'healthFactor', [alice.address]);
log(`health factor after the drop: ${healthAfter}`);

// 4. Open the sealed-bid auction.
await send(dave, ADDR.pool, ABIS.pool, 'openAuction', [alice.address], 'openAuction(alice)');
const id = await read(ADDR.pool, ABIS.pool, 'activeAuction', [alice.address]);
const opened = await read(ADDR.auction, ABIS.auction, 'getAuction', [id]);
log(`auction ${id}: repay ${opened[1]}, maxGiveBack ${opened[2]}, deadline ${opened[3]}`);

// 5. Two liquidators submit encrypted bids. Nobody can read them.
if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
const sepoliaClient = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com') });
const fhevm = createFhevmClient({
  publicClient,
  chain: fhevmBscTestnet,
  options: { keyVerification: { chain: fhevmSepolia, client: sepoliaClient } },
});
await fhevm.ready;

async function bid(account, giveBack, label) {
  const { encryptedValues, inputProof } = await fhevm.encryptValues({
    values: [{ type: 'euint128', value: giveBack }],
    contractAddress: ADDR.auction,
    userAddress: account.address,
  });
  await send(account, ADDR.auction, ABIS.auction, 'submitBid', [id, encryptedValues[0], inputProof], label);
}
for (const [name, acct] of [['bob', bob], ['carol', carol]]) {
  if ((await read(ADDR.mUSD, ABIS.token, 'balanceOf', [acct.address])) < parseUnits('1000', 18)) {
    await send(acct, ADDR.mUSD, ABIS.token, 'mint', [acct.address, parseUnits('1000', 18)], `${name} mints 1,000 mUSD`);
  }
  if ((await read(ADDR.mUSD, ABIS.token, 'allowance', [acct.address, ADDR.pool])) < parseUnits('1000', 18)) {
    await send(acct, ADDR.mUSD, ABIS.token, 'approve', [ADDR.pool, parseUnits('1000', 18)], `${name} approves pool`);
  }
}
await bid(bob, parseUnits('10', 18), 'bob submits sealed bid (encrypted)');
await bid(carol, parseUnits('18', 18), 'carol submits sealed bid (encrypted)');

// 6. Wait for the bidding window (10 minutes) to close, then close and reveal ONLY the winner.
const now = BigInt(Math.floor(Date.now() / 1000));
const wait = Number(opened[3]) - Number(now) + 5;
if (wait > 0) { log(`waiting ${wait}s for the bidding window to close`); await new Promise((r) => setTimeout(r, wait * 1000)); }
await send(dave, ADDR.auction, ABIS.auction, 'close', [id], 'close(auction) - only the winner becomes public');
const closed = await read(ADDR.auction, ABIS.auction, 'getAuction', [id]);
const bidHandle = closed[7];
const bidderHandle = closed[8];
log(`publicly decryptable handles: bestBid ${bidHandle}, bestBidder ${bidderHandle}`);

const bidProof = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [bidHandle] });
const bidderProof = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [bidderHandle] });
log(`revealed: winning bid ${bidProof.clearValues[0]}, winner ${bidderProof.clearValues[0]}`);

// 7. Settle. The winner repays the debt, the borrower gets the surplus.
await send(dave, ADDR.auction, ABIS.auction, 'settle', [
  id,
  { handles: bidProof.checkSignaturesArgs.handlesList, cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidProof.checkSignaturesArgs.decryptionProof },
  { handles: bidderProof.checkSignaturesArgs.handlesList, cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidderProof.checkSignaturesArgs.decryptionProof },
], 'settle(auction)');

const settled = await read(ADDR.auction, ABIS.auction, 'getAuction', [id]);
run.result = {
  auctionId: Number(id),
  repayAmount: opened[1].toString(),
  maxGiveBack: opened[2].toString(),
  winner: settled[9],
  winningBid: settled[10].toString(),
  aliceDebtAfter: (await read(ADDR.pool, ABIS.pool, 'debtOf', [alice.address])).toString(),
  aliceCollateralAfter: (await read(ADDR.mBNB, ABIS.token, 'balanceOf', [alice.address])).toString(),
  carolCollateralAfter: (await read(ADDR.mBNB, ABIS.token, 'balanceOf', [carol.address])).toString(),
  healthBefore: healthBefore.toString(),
  healthAfter: healthAfter.toString(),
};
log(`result: winner ${run.result.winner}, winning bid ${run.result.winningBid}, alice collateral ${run.result.aliceCollateralAfter}`);
fs.writeFileSync(`docs/runs/${new Date().toISOString().slice(0, 10)}-run.json`, JSON.stringify(run, null, 2));
console.log('saved run');
