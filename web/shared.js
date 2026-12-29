// Surplus web: shared chain config, ABIs, theme and wallet helpers.
import { createPublicClient, http, fallback, createWalletClient, custom, formatUnits, parseUnits, decodeFunctionData } from 'https://esm.sh/viem@2.45.3';

export const CHAIN = {
  id: 97,
  name: 'BNB Chain Testnet',
  nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
  rpcUrls: { default: { http: ['https://97.rpc.thirdweb.com'] } },
  blockExplorers: { default: { name: 'BscScan', url: 'https://testnet.bscscan.com' } },
};

export const CONFIG = {
  chainId: 97,
  pool: '0x49525129c8ed85743c99cfcfdf8cc074ad659906',
  auction: '0x199Fce7E1c7f8c39eE722498518178cEB0335512',
  deployBlock: 150940128n, // block the pool (and its auction) was deployed in
  priceSource: '0x9745C991B6A09Bc625551350B0e082391d15d5F8',
  tslab: '0x10d63B1203E5A0719AbbE927C8BFc87135b2F129',
  venusOracle: '0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823',
  musd: '0x10e52AE1548EC0603391f1154747dEC036c8C1F1',
  // Zama's confidential USDC (ERC-7984) on BSC testnet; the give-back is paid in it. It wraps USDCMock.
  cusdc: '0xbD875FBC6048461f703691793049Da082CeF9e78',
  usdc: '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC',
  // The live run (docs/runs/2026-12-27-run-venus.json): the give-back is encrypted on chain; this is what
  // Alice decrypted with her own key. Bob, and anyone else, is refused.
  demoRun: { auctionId: 1, borrowerName: 'Alice', aliceDecrypted: '70', runFile: 'docs/runs/2026-12-27-run-venus.json' },
  // What each recorded run's borrower decrypted with its own key (the amount is encrypted on chain).
  runs: {
    1: { borrowerName: 'Alice', decrypted: '70', runFile: 'docs/runs/2026-12-27-run-venus.json' },
    2: { borrowerName: 'the demo borrower', decrypted: '70', runFile: 'docs/runs/2026-12-27-run-live-site.json' },
    3: { borrowerName: 'the demo borrower', decrypted: '70', runFile: 'docs/runs/2026-12-28-run-live-site.json' },
    4: { borrowerName: 'the demo borrower', decrypted: '70', runFile: 'docs/runs/2026-12-29-run-live-site.json' },
  },
  alice: '0x26DaC2eC5D4AA21dC01Cd5C56dA40705565058FB',
  bob: '0x31f917123B12152843079dBA9D1EE525cD2737A5',
  carol: '0x768383850212058Fa4eA2743c8cfcf6D453eefFA',
  dave: '0x8AD7C99fC8c6ccE6de5BF28ABd2d76C4B6A76709',
};

export const ABIS = {
  pool: [
    { type: 'function', name: 'suppliedOf', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'debtOf', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'supplyShares', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'collateralValueOf', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'maxBorrow', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'collateralOf', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'healthFactor', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'activeAuction', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'auction', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
    { type: 'function', name: 'depositSupply', stateMutability: 'nonpayable', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'withdrawSupply', stateMutability: 'nonpayable', inputs: [{ name: 'shares', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'depositCollateral', stateMutability: 'nonpayable', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'withdrawCollateral', stateMutability: 'nonpayable', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'borrow', stateMutability: 'nonpayable', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'repay', stateMutability: 'nonpayable', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'openAuction', stateMutability: 'nonpayable', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'collateralFactorBps', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'liquidationThresholdBps', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'liquidationIncentiveBps', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  ],
  // Generated from artifacts/contracts/LiquidationAuction.sol (the confidential-cUSDC version).
  auction: [{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"}],"name":"AuctionCancelled","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"},{"indexed":false,"internalType":"bytes32","name":"bestBidderHandle","type":"bytes32"}],"name":"AuctionClosed","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"},{"indexed":true,"internalType":"address","name":"borrower","type":"address"},{"indexed":false,"internalType":"uint256","name":"repayAmount","type":"uint256"},{"indexed":false,"internalType":"uint256","name":"maxGiveBack","type":"uint256"},{"indexed":false,"internalType":"uint256","name":"deadline","type":"uint256"}],"name":"AuctionOpened","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"},{"indexed":true,"internalType":"address","name":"winner","type":"address"},{"indexed":false,"internalType":"uint256","name":"repayAmount","type":"uint256"},{"indexed":false,"internalType":"bytes32","name":"giveBackHandle","type":"bytes32"}],"name":"AuctionSettled","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"},{"indexed":true,"internalType":"address","name":"bidder","type":"address"}],"name":"BidSubmitted","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"},{"indexed":true,"internalType":"address","name":"bidder","type":"address"},{"indexed":false,"internalType":"uint256","name":"amount","type":"uint256"},{"indexed":false,"internalType":"uint64","name":"giveBackEscrow","type":"uint64"}],"name":"DepositLocked","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"},{"indexed":true,"internalType":"address","name":"bidder","type":"address"},{"indexed":false,"internalType":"uint256","name":"amount","type":"uint256"}],"name":"DepositWithdrawn","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"},{"indexed":true,"internalType":"address","name":"liquidator","type":"address"},{"indexed":false,"internalType":"uint256","name":"repaid","type":"uint256"}],"name":"FallbackLiquidated","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"uint256","name":"id","type":"uint256"}],"name":"LiquidationCalledOff","type":"event"},{"anonymous":false,"inputs":[{"indexed":false,"internalType":"bytes32[]","name":"handlesList","type":"bytes32[]"},{"indexed":false,"internalType":"bytes","name":"abiEncodedCleartexts","type":"bytes"}],"name":"PublicDecryptionVerified","type":"event"},{"inputs":[],"name":"BID_WINDOW","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"UNIT_SCALE","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"auctionCount","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"}],"name":"cancelExpired","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"}],"name":"close","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"confidentialProtocolId","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"debtToken","outputs":[{"internalType":"contract IERC20","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"","type":"uint256"},{"internalType":"address","name":"","type":"address"}],"name":"deposits","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"},{"internalType":"address","name":"bidder","type":"address"}],"name":"escrowOf","outputs":[{"internalType":"bytes32","name":"","type":"bytes32"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"}],"name":"fallbackLiquidate","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"}],"name":"getAuction","outputs":[{"internalType":"address","name":"borrower","type":"address"},{"internalType":"uint256","name":"repayAmount","type":"uint256"},{"internalType":"uint256","name":"maxGiveBack","type":"uint256"},{"internalType":"uint256","name":"deadline","type":"uint256"},{"internalType":"bool","name":"closed","type":"bool"},{"internalType":"bool","name":"settled","type":"bool"},{"internalType":"bool","name":"anyBid","type":"bool"},{"internalType":"bytes32","name":"bestBidHandle","type":"bytes32"},{"internalType":"bytes32","name":"bestBidderHandle","type":"bytes32"},{"internalType":"address","name":"winner","type":"address"},{"internalType":"bytes32","name":"giveBackHandle","type":"bytes32"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"giveBackToken","outputs":[{"internalType":"contract IConfidentialToken","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"","type":"uint256"},{"internalType":"address","name":"","type":"address"}],"name":"hasEscrow","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"address","name":"borrower","type":"address"},{"internalType":"uint256","name":"repayAmount","type":"uint256"},{"internalType":"uint256","name":"maxGiveBack","type":"uint256"}],"name":"openAuction","outputs":[{"internalType":"uint256","name":"id","type":"uint256"}],"stateMutability":"nonpayable","type":"function"},{"inputs":[],"name":"pool","outputs":[{"internalType":"address","name":"","type":"address"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"},{"components":[{"internalType":"bytes32[]","name":"handles","type":"bytes32[]"},{"internalType":"bytes","name":"cleartext","type":"bytes"},{"internalType":"bytes","name":"proof","type":"bytes"}],"internalType":"struct LiquidationAuction.PublicProof","name":"bidder","type":"tuple"}],"name":"settle","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"},{"internalType":"externalEuint64","name":"encryptedBid","type":"bytes32"},{"internalType":"bytes","name":"inputProof","type":"bytes"}],"name":"submitBid","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"uint256","name":"id","type":"uint256"}],"name":"withdrawDeposit","outputs":[],"stateMutability":"nonpayable","type":"function"}],
  // Zama's confidential USDC (ERC-7984) and the test USDC it wraps.
  cusdc: [
    { type: 'function', name: 'wrap', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'amount', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'setOperator', stateMutability: 'nonpayable', inputs: [{ name: 'operator', type: 'address' }, { name: 'until', type: 'uint48' }], outputs: [] },
    { type: 'function', name: 'isOperator', stateMutability: 'view', inputs: [{ name: 'holder', type: 'address' }, { name: 'spender', type: 'address' }], outputs: [{ type: 'bool' }] },
    { type: 'function', name: 'confidentialBalanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'bytes32' }] },
  ],
  erc20: [
    { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }, { name: 's', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 's', type: 'address' }, { name: 'v', type: 'uint256' }], outputs: [{ type: 'bool' }] },
    { type: 'function', name: 'mint', stateMutability: 'nonpayable', inputs: [{ name: 'to', type: 'address' }, { name: 'v', type: 'uint256' }], outputs: [] },
  ],
  tslab: [
    { type: 'function', name: 'faucet', stateMutability: 'nonpayable', inputs: [{ name: 'amount', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'a', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ name: 'o', type: 'address' }, { name: 's', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ name: 's', type: 'address' }, { name: 'v', type: 'uint256' }], outputs: [{ type: 'bool' }] },
  ],
  price: [
    { type: 'function', name: 'price', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'drillBps', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  ],
};


// ── icons (inline SVG, no blank placeholders) ────────────
export const ICONS = {
  surplus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 18 18 6"/><path d="M8 6h10v10"/></svg>',
  bnb: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5 7.2 7.3l1.9 1.9L12 6.3l2.9 2.9 1.9-1.9L12 2.5Zm-5.6 5.6L4.5 10l1.9 1.9L8.3 10 6.4 8.1Zm11.2 0L15.7 10l1.9 1.9L19.5 10l-1.9-1.9ZM12 8.2 9.4 10.8 12 13.4l2.6-2.6L12 8.2Zm-5.6 4.6L4.5 14.7l1.9 1.9 1.9-1.9-1.9-1.9Zm11.2 0-1.9 1.9 1.9 1.9 1.9-1.9-1.9-1.9ZM12 15.1l-2.6 2.6L12 20.3l2.6-2.6L12 15.1Z"/></svg>',
  tslab: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#0f3d2e"/><path d="M6 7.5h12v2.4h-4.8V18h-2.4V9.9H6V7.5Z" fill="#fff"/></svg>',
  musd: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#2775ca"/><path d="M12 5.5v13M15 8.6c-.6-.8-1.7-1.2-3-1.2-1.8 0-3 .9-3 2.1 0 1.2 1 1.8 3 2.2 2 .4 3 1 3 2.2 0 1.2-1.2 2.1-3 2.1-1.3 0-2.4-.4-3-1.2" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round"/></svg>',
  venus: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="#6b4cf6"/><path d="M7 8h2.4l2.6 6 2.6-6H17l-4.3 9h-1.4L7 8Z" fill="#fff"/></svg>',
  zama: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#111827" stroke="#3b4a6b" stroke-width="1.5"/><path d="M7.5 8h9l-6.5 8h6.5" fill="none" stroke="#9db4ff" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/></svg>',
  wallet: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h12v4"/><path d="M3 7v10a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2Z"/><circle cx="16.5" cy="14" r="1.2" fill="currentColor" stroke="none"/></svg>',
  coin: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5v9M14.6 9.6c-.5-.6-1.4-1-2.6-1-1.5 0-2.5.7-2.5 1.7 0 1 .8 1.5 2.5 1.8 1.7.3 2.5.8 2.5 1.8s-1 1.7-2.5 1.7c-1.1 0-2-.3-2.6-1"/></svg>',
  activity: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-6 5 12 2.5-6h4"/></svg>',
  price: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17 10 11l4 4 6-7"/><path d="M15 8h5v5"/></svg>',
  clock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  gavel: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m14 4 6 6-2 2-6-6 2-2ZM4 20l8-8"/><path d="m9 9 6 6"/></svg>',
  lock: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  eyeOff: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.4 2.6-3 4M6.6 6.7C4.4 8.2 2.7 10.4 2 12c1 2.5 5 7 10 7 1.6 0 3.1-.4 4.4-1.1"/></svg>',
  arrowUpRight: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7"/><path d="M9 7h8v8"/></svg>',
  shield: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v6c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6l-7-3Z"/></svg>',
};

export const RPC = ['https://97.rpc.thirdweb.com', 'https://bsc-testnet-rpc.publicnode.com'];
export const publicClient = createPublicClient({ chain: CHAIN, transport: fallback(RPC.map((u) => http(u, { timeout: 20000 })), { retryCount: 3, retryDelay: 800 }) });

export const fmt = (v, d = 18, n = 2) => Number(formatUnits(v ?? 0n, d)).toLocaleString(undefined, { maximumFractionDigits: n });
export const fmtUsd = (v) => '$' + fmt(v, 18, 2);
export const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
export const txLink = (h) => `https://testnet.bscscan.com/tx/${h}`;
export const addrLink = (a) => `https://testnet.bscscan.com/address/${a}`;

// Count the sealed bids on an auction from its BidSubmitted events (amounts stay encrypted; only the count is public).
// Bids can only arrive in the bidding window (BID_WINDOW = 10 min before the deadline), so we find the
// blocks for that window from the deadline timestamp and search only those, in chunks the public RPCs accept.
const BID_EVENT = { type: 'event', name: 'BidSubmitted', inputs: [{ name: 'id', type: 'uint256', indexed: true }, { name: 'bidder', type: 'address', indexed: true }] };
async function blockAt(ts, latest) {
  let guess = latest.number - BigInt(Math.round((Number(latest.timestamp) - ts) / 0.45));
  for (let i = 0; i < 4; i++) {
    const b = await publicClient.getBlock({ blockNumber: guess < 1n ? 1n : guess > latest.number ? latest.number : guess });
    const off = Math.round((ts - Number(b.timestamp)) / 0.45);
    if (Math.abs(off) < 20) return b.number;
    guess = b.number + BigInt(off);
  }
  return guess;
}
// The BidSubmitted logs of an auction (bidder + transaction), or null if the RPCs refuse.
export async function bidLogs(id, deadline) {
  try {
    const latest = await publicClient.getBlock();
    const dl = Number(deadline);
    let from = (await blockAt(dl - 600, latest)) - 300n;
    let to = (await blockAt(dl, latest)) + 300n;
    if (from < CONFIG.deployBlock) from = CONFIG.deployBlock;
    if (to > latest.number) to = latest.number;
    const ranges = [];
    for (let f = from; f <= to; f += 1000n) ranges.push([f, f + 999n < to ? f + 999n : to]);
    const parts = await Promise.all(ranges.map(([fromBlock, toBlock]) =>
      publicClient.getLogs({ address: CONFIG.auction, event: BID_EVENT, args: { id: BigInt(id) }, fromBlock, toBlock })));
    return parts.flat();
  } catch { return null; }
}
export async function countBids(id, deadline) {
  const logs = await bidLogs(id, deadline);
  return logs ? logs.length : null;
}
// The sealed bids of an auction as they sit on chain: who bid, in which transaction, and the encrypted
// input handle the contract received. The amount is not in any of it.
export async function sealedBids(id, deadline) {
  const logs = await bidLogs(id, deadline);
  if (!logs) return null;
  return Promise.all(logs.map(async (l) => {
    let handle = null;
    try {
      const t = await publicClient.getTransaction({ hash: l.transactionHash });
      handle = decodeFunctionData({ abi: ABIS.auction, data: t.input }).args[1];
    } catch { /* the handle is optional; the bid still counts */ }
    return { bidder: l.args.bidder, tx: l.transactionHash, handle };
  }));
}
export function nameOf(addr) {
  const a = (addr || '').toLowerCase();
  if (a === CONFIG.bob.toLowerCase()) return 'Bob';
  if (a === CONFIG.carol.toLowerCase()) return 'Carol';
  if (a === CONFIG.alice.toLowerCase()) return 'Alice';
  return null;
}

export function paintIcons() {
  document.querySelectorAll('[data-icon]').forEach((el) => { const n = el.dataset.icon; if (ICONS[n]) el.innerHTML = ICONS[n]; });
}

// ── theme (black and white backgrounds) ──────────────────
export function initTheme() {
  const saved = localStorage.getItem('surplus-theme');
  const prefersLight = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;
  const theme = saved || (prefersLight ? 'light' : 'dark');
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('surplus-theme', next);
      paintThemeIcon();
    });
  });
  paintThemeIcon();
}
function paintThemeIcon() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.innerHTML = dark
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  });
}

// ── wallet ───────────────────────────────────────────────
export async function connectWallet() {
  if (!window.ethereum) throw new Error('MetaMask not found. Install it or open in a wallet browser.');
  const [addr] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: '0x61' }] });
  } catch (e) {
    if (e.code === 4902 || String(e.message).includes('Unrecognized')) {
      await window.ethereum.request({ method: 'wallet_addEthereumChain', params: [{ chainId: '0x61', chainName: 'BNB Smart Chain Testnet', nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 }, rpcUrls: ['https://97.rpc.thirdweb.com'], blockExplorerUrls: ['https://testnet.bscscan.com'] }] });
    }
  }
  return addr;
}
export function walletFor(account) {
  return createWalletClient({ account, chain: CHAIN, transport: custom(window.ethereum) });
}
export { parseUnits, formatUnits };
