// Read a sealed bid straight from BSC testnet and show what it holds.
// Usage: node scripts/check-bid.mjs [txHash] [amount]
// Defaults: Bob's bid on auction 1, which offered a give-back of 40. Needs no key.
import fs from 'node:fs';
import { createPublicClient, http, decodeFunctionData, toHex, pad } from 'viem';
import { bscTestnet } from 'viem/chains';

const hash = process.argv[2] || '0xbf54c9711cb831e8fe621ac8dce249b8489e8544a928369144970cfccf4606d7';
const amount = BigInt(process.argv[3] || 40);
const rpc = process.env.BSC_TESTNET_RPC_URL || 'https://bsc-testnet-rpc.publicnode.com';

const client = createPublicClient({ chain: bscTestnet, transport: http(rpc) });
const { abi } = JSON.parse(fs.readFileSync('artifacts/contracts/LiquidationAuction.sol/LiquidationAuction.json', 'utf8'));
const tx = await client.getTransaction({ hash });
const { functionName, args } = decodeFunctionData({ abi, data: tx.input });

console.log(`tx       ${hash}`);
console.log(`from     ${tx.from}`);
console.log(`to       ${tx.to}  (LiquidationAuction)`);
console.log(`call     ${functionName}(id=${args[0]}, encryptedBid, inputProof)`);
console.log(`bid      ${args[1]}  (an FHE handle, not a number)`);
console.log(`proof    ${(args[2].length - 2) / 2} bytes of FHEVM input proof`);
console.log('');
console.log(`Searching all ${(tx.input.length - 2) / 2} bytes of the input for the amount ${amount}:`);
let any = false;
for (const [label, v] of [[`${amount}`, amount], [`${amount} x 10^6 (cUSDC units)`, amount * 10n ** 6n], [`${amount} x 10^18`, amount * 10n ** 18n]]) {
  const hit = tx.input.toLowerCase().includes(pad(toHex(v)).slice(2));
  any ||= hit;
  console.log(`  ${label.padEnd(28)} ${hit ? 'FOUND' : 'not present'}`);
}
console.log('');
console.log(any ? 'The amount is visible on chain.' : 'The amount is not on chain. Only the encrypted handle and its proof are.');
