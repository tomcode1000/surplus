// Finish the live Surplus run: close after the deadline, reveal the winner, settle, save evidence.
// Usage: node scripts/finish-venus.mjs
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http, fallback } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fhevmBscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';

const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const transport = fallback([http('https://97.rpc.thirdweb.com', { timeout: 30_000 }), http('https://bsc-testnet-rpc.publicnode.com', { timeout: 30_000 })], { retryCount: 6, retryDelay: 1500 });
const publicClient = createPublicClient({ chain: bscTestnet, transport });
const GASSPRICE = 50_000_000n;
const dave = privateKeyToAccount(env.BSC_TESTNET_PRIVATE_KEY);
const wallet = createWalletClient({ account: dave, chain: bscTestnet, transport });
const abi = (p) => JSON.parse(fs.readFileSync(`artifacts/contracts/${p}`, 'utf8')).abi;
const ABIS = { pool: abi('LendingPool.sol/LendingPool.json'), auction: abi('LiquidationAuction.sol/LiquidationAuction.json'), token: abi('mocks/MockToken.sol/MockToken.json') };
const depFile = fs.readdirSync('docs/runs').filter((f) => f.endsWith('-deploy-venus.json')).sort().pop();
const dep = JSON.parse(fs.readFileSync(`docs/runs/${depFile}`, 'utf8'));
const POOL = dep.pool;
const AUCTION = dep.auction;
const TSLAB = dep.collateral.address;
const id = 1n;

const read = (address, abi_, functionName, args = []) => publicClient.readContract({ address, abi: abi_, functionName, args });

const a0 = await read(AUCTION, ABIS.auction, 'getAuction', [id]);
console.log('auction 1: deadline', a0[3], 'anyBid', a0[6], 'closed', a0[4], 'settled', a0[5]);

// Wait until the chain's latest block timestamp is past the deadline.
for (;;) {
  const block = await publicClient.getBlock();
  if (BigInt(block.timestamp) >= a0[3]) break;
  console.log('waiting: latest block timestamp', block.timestamp, '< deadline', a0[3]);
  await new Promise((r) => setTimeout(r, 5000));
}

let hash = await wallet.writeContract({ address: AUCTION, abi: ABIS.auction, functionName: 'close', args: [id], gasPrice: GASSPRICE });
await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
const closeTx = hash;
console.log('close:', hash);
const closed = await read(AUCTION, ABIS.auction, 'getAuction', [id]);
const bidHandle = closed[7];
const bidderHandle = closed[8];
console.log('bestBid handle', bidHandle, 'bestBidder handle', bidderHandle);

if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
const sep = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 20000 }) });
const fhevm = createFhevmClient({ publicClient, chain: fhevmBscTestnet, options: { keyVerification: { chain: fhevmSepolia, client: sep } } });
const t = Date.now();
await fhevm.ready;
console.log('fhevm ready after', (Date.now() - t) / 1000, 's');
const bidProof = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [bidHandle] });
const bidderProof = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [bidderHandle] });
console.log('revealed winning bid', bidProof.clearValues[0].toString(), 'winner', bidderProof.clearValues[0]);

hash = await wallet.writeContract({
  address: AUCTION, abi: ABIS.auction, functionName: 'settle', args: [
    id,
    { handles: bidProof.checkSignaturesArgs.handlesList, cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidProof.checkSignaturesArgs.decryptionProof },
    { handles: bidderProof.checkSignaturesArgs.handlesList, cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidderProof.checkSignaturesArgs.decryptionProof },
  ], gasPrice: GASSPRICE,
});
const rc = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
console.log('settle:', hash, 'status', rc.status);
// The losing bidder takes its locked deposit back (the winner's deposit paid the debt).
const { keccak256, toHex } = await import('viem');
// same derivation as scripts/run-venus.mjs
const derive = (name) => privateKeyToAccount(keccak256(toHex(`surplus-demo-${name}-${env.BSC_TESTNET_PRIVATE_KEY.slice(2, 18)}`)));
const withdrawTxs = {};
for (const [name, acct] of [['bob', derive('bob')], ['carol', derive('carol')]]) {
  const d = await read(AUCTION, ABIS.auction, 'deposits', [id, acct.address]);
  if (d > 0n) {
    const w = createWalletClient({ account: acct, chain: bscTestnet, transport });
    const h = await w.writeContract({ address: AUCTION, abi: ABIS.auction, functionName: 'withdrawDeposit', args: [id], gasPrice: GASSPRICE });
    await publicClient.waitForTransactionReceipt({ hash: h, timeout: 180_000 });
    withdrawTxs[name] = h;
    console.log(`${name} takes its deposit back:`, h);
  }
}

const settled = await read(AUCTION, ABIS.auction, 'getAuction', [id]);
const result = {
  winner: settled[9], winningBid: settled[10].toString(),
  aliceDebtAfter: (await read(POOL, ABIS.pool, 'debtOf', ['0x26DaC2eC5D4AA21dC01Cd5C56dA40705565058FB'])).toString(),
  aliceCollateralAfter: (await read(TSLAB, ABIS.token, 'balanceOf', ['0x26DaC2eC5D4AA21dC01Cd5C56dA40705565058FB'])).toString(),
  carolCollateralAfter: (await read(TSLAB, ABIS.token, 'balanceOf', ['0x768383850212058Fa4eA2743c8cfcf6D453eefFA'])).toString(),
};
console.log(JSON.stringify(result, null, 1));
fs.writeFileSync(`docs/runs/${new Date().toISOString().slice(0, 10)}-finish-venus.json`, JSON.stringify({ date: new Date().toISOString(), deployment: depFile, auction: AUCTION, closeTx, settleTx: hash, withdrawTxs, result, bidHandle, bidderHandle }, null, 2));
