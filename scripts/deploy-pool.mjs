// Deploy only the LendingPool (the first three contracts are already live from scripts/deploy.mjs)
// and write the full deployment record to docs/runs/.
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

const env = Object.fromEntries(
  fs.readFileSync('.env', 'utf8').split(/\r?\n/).filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const account = privateKeyToAccount(env.BSC_TESTNET_PRIVATE_KEY);
const transport = http(env.BSC_TESTNET_RPC_URL);
const wallet = createWalletClient({ account, chain: bscTestnet, transport });
const publicClient = createPublicClient({ chain: bscTestnet, transport });

const artifact = (p) => JSON.parse(fs.readFileSync(`artifacts/contracts/${p}`, 'utf8'));

const collateral = '0xe9D4FCa73fD4440bcF6537A85D91275DaB9D454D';
const debt = '0x10e52AE1548EC0603391f1154747dEC036c8C1F1';
const oracle = '0xEd3c4b617910d56042195fE15cBE11eDfc6276B1';

const { abi, bytecode } = artifact('LendingPool.sol/LendingPool.json');
// 0.05 gwei: the network's minimum accepted price; the default suggestion is 0.1 gwei.
const hash = await wallet.deployContract({ abi, bytecode, args: [collateral, debt, oracle], gas: 3_600_000n, gasPrice: 50_000_000n });
const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
console.log('LendingPool:', receipt.contractAddress, 'tx', hash, 'gas', receipt.gasUsed.toString(), 'status', receipt.status);
const auction = await publicClient.readContract({ address: receipt.contractAddress, abi, functionName: 'auction' });
const bal = await publicClient.getBalance({ address: account.address });

const run = {
  date: new Date().toISOString(),
  network: 'bsc-testnet',
  chainId: 97,
  deployer: account.address,
  deployments: [
    { name: 'MockToken mBNB', address: collateral, txHash: '0x' + 'see below', block: 0 },
    { name: 'MockToken mUSD', address: debt },
    { name: 'MockOracle', address: oracle },
    { name: 'LendingPool', address: receipt.contractAddress, txHash: hash, block: Number(receipt.blockNumber), gasUsed: receipt.gasUsed.toString(), status: receipt.status },
  ],
  auction,
  tokens: { collateral: { name: 'mBNB', address: collateral, decimals: 18 }, debt: { name: 'mUSD', address: debt, decimals: 18 } },
  oracle: { address: oracle, price: (100n * 10n ** 18n).toString() },
  deployerBalanceAfter: bal.toString(),
};
fs.writeFileSync(`docs/runs/${new Date().toISOString().slice(0, 10)}-deploy.json`, JSON.stringify(run, null, 2));
console.log('auction:', auction);
console.log('balance after:', Number(bal) / 1e18, 'tBNB');
