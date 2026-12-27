// Deploy Surplus on BNB Smart Chain testnet using Venus's testnet TSLAB token and Venus's oracle.
// Usage: node scripts/deploy-venus.mjs
import fs from 'node:fs';
import { createWalletClient, createPublicClient, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

const TSLAB = '0x10d63B1203E5A0719AbbE927C8BFc87135b2F129';
const VENUS_ORACLE = '0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823';
// Zama's confidential USDC (ERC-7984) on BSC testnet: the give-back is paid in it. Wraps USDCMock 0xF468...24DC.
const CUSDC = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const USDC = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';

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
  const hash = await wallet.deployContract({ abi, bytecode, args, gas: 8_000_000n, gasPrice: 50_000_000n });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== 'success') throw new Error(`${name} deploy failed: ${hash}`);
  console.log(`${name}: ${receipt.contractAddress}  tx ${hash}  gas ${receipt.gasUsed}`);
  return { name, address: receipt.contractAddress, txHash: hash, block: Number(receipt.blockNumber), gasUsed: receipt.gasUsed.toString() };
}

const run = { date: new Date().toISOString(), network: 'bsc-testnet', chainId: 97, deployer: account.address, deployments: [] };
// Reuse the mUSD mock already deployed on testnet (0x10e5...C1F1) to save gas.
const debt = '0x10e52AE1548EC0603391f1154747dEC036c8C1F1';
run.deployments.push({ name: 'MockToken mUSD (debt, already deployed)', address: debt });
// VenusPriceSource was already deployed (nonce 11) in the first attempt; reuse it.
const oracle = '0x9745C991B6A09Bc625551350B0e082391d15d5F8';
run.deployments.push({ name: 'VenusPriceSource (already deployed)', address: oracle });
run.deployments.push(await deploy('LendingPool', 'LendingPool.sol/LendingPool.json', [TSLAB, debt, oracle, CUSDC]));

const poolAbi = artifact('LendingPool.sol/LendingPool.json').abi;
const auction = await publicClient.readContract({ address: run.deployments[2].address, abi: poolAbi, functionName: 'auction' });
const price = await publicClient.readContract({ address: oracle, abi: artifact('VenusPriceSource.sol/VenusPriceSource.json').abi, functionName: 'price' });
const bal = await publicClient.getBalance({ address: account.address });

Object.assign(run, {
  collateral: { name: 'TSLAB', address: TSLAB, note: 'Venus testnet TSLAB token (not ours), faucet(uint256)' },
  venusOracle: VENUS_ORACLE,
  priceSource: oracle,
  priceNow: price.toString(),
  debt: { name: 'mUSD', address: debt, decimals: 18 },
  giveBackToken: { name: 'cUSDCMock (Zama, ERC-7984)', address: CUSDC, underlying: USDC, decimals: 6 },
  pool: run.deployments[2].address,
  auction,
  deployerBalanceAfter: bal.toString(),
});
fs.writeFileSync(`docs/runs/${new Date().toISOString().slice(0, 10)}-deploy-venus.json`, JSON.stringify(run, null, 2));
console.log('pool:', run.pool, 'auction:', auction, 'price:', Number(price) / 1e18);
console.log('balance after:', Number(bal) / 1e18, 'tBNB');
