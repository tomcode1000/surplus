// Surplus web — shared chain config, ABIs, theme and wallet helpers.
import { createPublicClient, http, fallback, createWalletClient, custom, formatUnits, parseUnits } from 'https://esm.sh/viem@2.45.3';

export const CHAIN = {
  id: 97,
  name: 'BNB Chain Testnet',
  nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
  rpcUrls: { default: { http: ['https://97.rpc.thirdweb.com'] } },
  blockExplorers: { default: { name: 'BscScan', url: 'https://testnet.bscscan.com' } },
};

export const CONFIG = {
  chainId: 97,
  pool: '0x1e5fec3dcdcc11b23e09e08910e1b61b3bd99d59',
  auction: '0x749FA44eBF32df3eF2c85836Cb825DD46EE3F647',
  priceSource: '0x9745C991B6A09Bc625551350B0e082391d15d5F8',
  tslab: '0x10d63B1203E5A0719AbbE927C8BFc87135b2F129',
  venusOracle: '0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823',
  musd: '0x10e52AE1548EC0603391f1154747dEC036c8C1F1',
  alice: '0x26DaC2eC5D4AA21dC01Cd5C56dA40705565058FB',
  bob: '0x31f917123B12152843079dBA9D1EE525cD2737A5',
  carol: '0x768383850212058Fa4eA2743c8cfcf6D453eefFA',
  dave: '0x8AD7C99fC8c6ccE6de5BF28ABd2d76C4B6A76709',
};

export const ABIS = {
  pool: [
    { type: 'function', name: 'suppliedOf', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'debtOf', stateMutability: 'view', inputs: [{ name: 'user', type: 'address' }], outputs: [{ type: 'uint256' }] },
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
  auction: [
    { type: 'function', name: 'auctionCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
    { type: 'function', name: 'getAuction', stateMutability: 'view', inputs: [{ name: 'id', type: 'uint256' }], outputs: [
      { name: 'borrower', type: 'address' }, { name: 'repayAmount', type: 'uint256' }, { name: 'maxGiveBack', type: 'uint256' }, { name: 'deadline', type: 'uint256' },
      { name: 'closed', type: 'bool' }, { name: 'settled', type: 'bool' }, { name: 'anyBid', type: 'bool' }, { name: 'bestBidHandle', type: 'bytes32' }, { name: 'bestBidderHandle', type: 'bytes32' }, { name: 'winner', type: 'address' }, { name: 'winningBid', type: 'uint256' } ] },
    { type: 'function', name: 'submitBid', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }, { name: 'encryptedBid', type: 'bytes32' }, { name: 'inputProof', type: 'bytes' }], outputs: [] },
    { type: 'function', name: 'close', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'cancelExpired', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }], outputs: [] },
    { type: 'function', name: 'settle', stateMutability: 'nonpayable', inputs: [{ name: 'id', type: 'uint256' }, { name: 'bid', type: 'tuple', components: [{ name: 'handles', type: 'bytes32[]' }, { name: 'cleartext', type: 'bytes' }, { name: 'proof', type: 'bytes' }] }, { name: 'bidder', type: 'tuple', components: [{ name: 'handles', type: 'bytes32[]' }, { name: 'cleartext', type: 'bytes' }, { name: 'proof', type: 'bytes' }] }], outputs: [] },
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

export const RPC = ['https://97.rpc.thirdweb.com', 'https://bsc-testnet-rpc.publicnode.com'];
export const publicClient = createPublicClient({ chain: CHAIN, transport: fallback(RPC.map((u) => http(u, { timeout: 20000 })), { retryCount: 3, retryDelay: 800 }) });

export const fmt = (v, d = 18, n = 2) => Number(formatUnits(v ?? 0n, d)).toLocaleString(undefined, { maximumFractionDigits: n });
export const fmtUsd = (v) => '$' + fmt(v, 18, 2);
export const short = (a) => (a ? a.slice(0, 6) + '…' + a.slice(-4) : '');
export const txLink = (h) => `https://testnet.bscscan.com/tx/${h}`;
export const addrLink = (a) => `https://testnet.bscscan.com/address/${a}`;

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
