// Public-decrypt the winning bid and winner (with retries — the gateway needs time to index the
// ciphertext), then settle the auction. Usage: node scripts/settle-venus.mjs
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http, fallback } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet, sepolia } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as fhevmBscTestnet, sepolia as fhevmSepolia } from '@fhevm/sdk/chains';

const env = Object.fromEntries(fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const transport = fallback([http('https://97.rpc.thirdweb.com', { timeout: 30_000 }), http('https://bsc-testnet-rpc.publicnode.com', { timeout: 30_000 })], { retryCount: 6, retryDelay: 1500 });
const publicClient = createPublicClient({ chain: bscTestnet, transport });
const dave = privateKeyToAccount(env.BSC_TESTNET_PRIVATE_KEY);
const wallet = createWalletClient({ account: dave, chain: bscTestnet, transport });
const abi = (p) => JSON.parse(fs.readFileSync(`artifacts/contracts/${p}`, 'utf8')).abi;
const ABIS = { pool: abi('LendingPool.sol/LendingPool.json'), auction: abi('LiquidationAuction.sol/LiquidationAuction.json') };
const dep = JSON.parse(fs.readFileSync('docs/runs/2026-12-24-deploy-venus.json', 'utf8'));
const POOL = dep.pool, AUCTION = dep.auction;
const id = 1n;

if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
const sep = createPublicClient({ chain: sepolia, transport: http('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 20000 }) });
const fhevm = createFhevmClient({ publicClient, chain: fhevmBscTestnet, options: { keyVerification: { chain: fhevmSepolia, client: sep } } });
await fhevm.ready;
console.log('fhevm ready');

const a = await publicClient.readContract({ address: AUCTION, abi: ABIS.auction, functionName: 'getAuction', args: [id] });
const bidHandle = a[7], bidderHandle = a[8];
console.log('handles', bidHandle, bidderHandle);

async function decryptRetry(handle, label) {
  for (let i = 0; i < 12; i++) {
    try {
      const res = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [handle] });
      console.log(label, 'clear:', res.clearValues[0].toString());
      return res;
    } catch (e) {
      console.log(label, 'attempt', i + 1, String(e.message).slice(0, 140));
      await new Promise((r) => setTimeout(r, 20_000));
    }
  }
  throw new Error(`${label}: still not decryptable`);
}
const bidProof = await decryptRetry(bidHandle, 'winning bid');
const bidderProof = await decryptRetry(bidderHandle, 'winner');
const hash = await wallet.writeContract({
  address: AUCTION, abi: ABIS.auction, functionName: 'settle', args: [
    id,
    { handles: bidProof.checkSignaturesArgs.handlesList, cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidProof.checkSignaturesArgs.decryptionProof },
    { handles: bidderProof.checkSignaturesArgs.handlesList, cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts, proof: bidderProof.checkSignaturesArgs.decryptionProof },
  ], gasPrice: 50_000_000n,
});
const rc = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
console.log('settle:', hash, 'status', rc.status);
const settled = await publicClient.readContract({ address: AUCTION, abi: ABIS.auction, functionName: 'getAuction', args: [id] });
const result = {
  winner: settled[9], winningBid: settled[10].toString(),
  aliceDebtAfter: (await publicClient.readContract({ address: POOL, abi: ABIS.pool, functionName: 'debtOf', args: ['0x26DaC2eC5D4AA21dC01Cd5C56dA40705565058FB'] })).toString(),
};
console.log(JSON.stringify(result, null, 1));
fs.writeFileSync('docs/runs/2026-12-24-settle-venus.json', JSON.stringify({ date: new Date().toISOString(), settleTx: hash, winner: result.winner, winningBid: result.winningBid, aliceDebtAfter: result.aliceDebtAfter, bidHandle, bidderHandle }, null, 2));
