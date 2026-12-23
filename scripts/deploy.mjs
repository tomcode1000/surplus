// Deploy Surplus to BNB Smart Chain testnet (chain 97) and record the evidence.
// Usage: node scripts/deploy.mjs   (reads .env: BSC_TESTNET_RPC_URL, BSC_TESTNET_PRIVATE_KEY)
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http, parseEther } from 'viem';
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

async function deploy(name, path, args) {
  const { abi, bytecode } = artifact(path);
  const hash = await wallet.deployContract({ abi, bytecode, args });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 120_000 });
  console.log(`${name}: ${receipt.contractAddress}  tx ${hash}`);
  return { name, address: receipt.contractAddress, txHash: hash, block: Number(receipt.blockNumber), gasUsed: receipt.gasUsed.toString() };
}

const run = { date: new Date().toISOString(), network: 'bsc-testnet', chainId: 97, deployer: account.address, deployments: [] };
run.deployments.push(await deploy('MockToken mBNB', 'mocks/MockToken.sol/MockToken.json', ['Mock BNB', 'mBNB', 18]));
run.deployments.push(await deploy('MockToken mUSD', 'mocks/MockToken.sol/MockToken.json', ['Mock USD', 'mUSD', 18]));
run.deployments.push(await deploy('MockOracle', 'mocks/MockOracle.sol/MockOracle.json', [100n * 10n ** 18n]));
const [col, debt, oracle] = run.deployments.map((d) => d.address);
run.deployments.push(await deploy('LendingPool', 'LendingPool.sol/LendingPool.json', [col, debt, oracle]));

const poolAbi = artifact('LendingPool.sol/LendingPool.json').abi;
const auction = await publicClient.readContract({ address: run.deployments[3].address, abi: poolAbi, functionName: 'auction' });
run.auction = auction;
run.tokens = { collateral: { name: 'mBNB', address: col, decimals: 18 }, debt: { name: 'mUSD', address: debt, decimals: 18 } };
run.oracle = { address: oracle, price: parseEther('100').toString() };
const bal = await publicClient.getBalance({ address: account.address });
run.deployerBalanceAfter = bal.toString();
fs.writeFileSync(`docs/runs/${new Date().toISOString().slice(0, 10)}-deploy.json`, JSON.stringify(run, null, 2));
console.log('auction:', auction);
console.log('balance after:', Number(bal) / 1e18, 'tBNB');
