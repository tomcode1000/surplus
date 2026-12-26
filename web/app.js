import { countBids, CONFIG, ABIS, publicClient, fmt, short, initTheme, connectWallet, walletFor, txLink, parseUnits, formatUnits, addrLink, paintIcons } from './shared.js?v=20261226h';

initTheme();
paintIcons();
const $ = (id) => document.getElementById(id);
let account = null;
let auctionId = 1n;
const KEEPER = localStorage.getItem('surplus-keeper') || 'http://127.0.0.1:8787';

$('pool-chip').href = addrLink(CONFIG.pool);
$('auction-chip').href = addrLink(CONFIG.auction);

// ── tabs ─────────────────────────────────────────────────
function showTab(tab) {
  for (const t of ['market', 'auction', 'verify']) $('view-' + t).classList.toggle('hide', t !== tab);
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === tab));
}
document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { location.hash = b.dataset.tab; }));
function route() { showTab((location.hash || '#market').slice(1)); }
window.addEventListener('hashchange', route);
route();

// ── connect ──────────────────────────────────────────────
$('connect').addEventListener('click', async () => {
  try {
    account = await connectWallet();
    $('connect').textContent = short(account);
    await refresh();
  } catch (e) { alert(e.message || String(e)); }
});

function msg(id, text, cls = '') { const el = $(id); el.textContent = text; el.className = 'msg ' + cls; el.classList.remove('hide'); }
function needWallet() { if (!account) { msg('act-msg', 'Connect your wallet first.', 'err'); return true; } return false; }

// ── read state ───────────────────────────────────────────
async function refresh() {
  try {
    const [price, supplied, a] = await Promise.all([
      publicClient.readContract({ address: CONFIG.priceSource, abi: ABIS.price, functionName: 'price' }),
      publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'suppliedOf', args: [CONFIG.dave] }),
      (async () => {
        const count = await publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'auctionCount' });
        auctionId = count > 0n ? count : 1n;
        return publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'getAuction', args: [auctionId] });
      })(),
    ]);
    $('p-price').textContent = '$' + fmt(price, 18, 0);
    $('p-supplied').textContent = fmt(supplied, 18, 0);
    paintAuction(a);
    if (account) {
      const [coll, debt, health, wT, wM, active] = await Promise.all([
        publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'collateralOf', args: [account] }),
        publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'debtOf', args: [account] }),
        publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'healthFactor', args: [account] }),
        publicClient.readContract({ address: CONFIG.tslab, abi: ABIS.tslab, functionName: 'balanceOf', args: [account] }),
        publicClient.readContract({ address: CONFIG.musd, abi: ABIS.erc20, functionName: 'balanceOf', args: [account] }),
        publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'activeAuction', args: [account] }),
      ]);
      $('p-collateral').textContent = fmt(coll) + ' TSLAB';
      $('p-debt').textContent = fmt(debt) + ' mUSD';
      $('p-debt-big').textContent = fmt(debt, 18, 0) + ' mUSD';
      const h = Number(health) / 1e18;
      $('p-health').textContent = h > 1e6 ? '∞' : h.toFixed(2);
      $('p-health').style.color = h < 1 ? 'var(--bad)' : '';
      $('p-health-big').textContent = h > 1e6 ? '∞' : h.toFixed(2);
      $('p-health-big').style.color = h < 1 ? 'var(--bad)' : '';
      $('p-wallet-tslab').textContent = fmt(wT) + ' TSLAB';
      $('p-wallet-musd').textContent = fmt(wM) + ' mUSD';
      $('p-auction').textContent = active === 0n ? 'none' : 'active';
    }
    updateActionUI();
    updateBidUI(a);
  } catch (e) { console.error(e); }
}
setInterval(refresh, 12000);

// ── auction panel ────────────────────────────────────────
let lastAuction = null;
const bidCounts = new Map();
let bidCountPending = false;
function auctionState(a) {
  const [, , , deadline, closed, settled, anyBid] = a;
  const now = Math.floor(Date.now() / 1000);
  if (settled) return 'Settled';
  if (closed) return 'Closed, winner revealed';
  if (anyBid && now < Number(deadline)) return 'Bidding open';
  if (!anyBid && now >= Number(deadline)) return 'Expired, no bids';
  return 'Open';
}
function paintAuction(a) {
  lastAuction = a;
  if ($('a-title')) $('a-title').textContent = 'Auction #' + auctionId;
  if ($('a-borrower')) $('a-borrower').textContent = 'Borrower ' + short(a[0]);
  const [, repay, maxGiveBack, deadline, closed, settled, anyBid, bidH, winH, winner, winningBid] = a;
  $('a-state').textContent = auctionState(a);
  $('a-repay-big').textContent = fmt(repay, 18, 0) + ' mUSD';
  $('a-repay').textContent = fmt(repay, 18, 2) + ' mUSD · 50% close factor';
  $('a-max-big').textContent = fmt(maxGiveBack, 18, 0) + ' mUSD';
  $('a-max').textContent = fmt(maxGiveBack, 18, 2) + ' mUSD · 10% bonus';
  const cached = bidCounts.get(String(auctionId));
  $('a-bids').textContent = !anyBid ? '0' : cached ? cached + ' sealed' : 'sealed';
  // once bidding has ended the count cannot change, so count once and keep it
  const ended = Math.floor(Date.now() / 1000) >= Number(deadline);
  if (anyBid && !(cached && ended) && !bidCountPending) {
    bidCountPending = true;
    countBids(auctionId, deadline).then((n) => { if (n) { bidCounts.set(String(auctionId), n); $('a-bids').textContent = n + ' sealed'; } }).finally(() => { bidCountPending = false; });
  }
  $('a-deadline').textContent = new Date(Number(deadline) * 1000).toLocaleString();
  $('a-bidh').textContent = bidH ? bidH.slice(0, 14) + '…' : '·';
  $('a-win').textContent = winH ? winH.slice(0, 14) + '…' : '·';
  $('a-winner').textContent = settled ? short(winner) : (closed ? 'revealed, settle pending' : 'hidden');
  $('a-winning').textContent = settled ? fmt(winningBid, 18, 2) + ' mUSD' : '·';
  const pct = maxGiveBack > 0n ? Math.round(Number((winningBid * 10000n) / maxGiveBack) / 100) : 0;
  $('a-keep').textContent = settled ? fmt(winningBid, 18, 2) + ' mUSD (' + pct + '% of the bonus)' : '·';
  if ($('a-losing')) $('a-losing').textContent = closed || settled ? 'never revealed' : 'sealed';
  $('bid-max').textContent = fmt(maxGiveBack, 18, 2) + ' mUSD';
  $('close-btn').disabled = !(anyBid && !closed && !settled && Math.floor(Date.now() / 1000) >= Number(deadline));
  $('cancel-btn').disabled = !(!anyBid && !closed && !settled && Math.floor(Date.now() / 1000) >= Number(deadline));
  $('close-btn').onclick = () => doTx('close', [auctionId], 'close');
  $('cancel-btn').onclick = () => doTx('cancelExpired', [auctionId], 'cancelExpired');
  if ($('bid-lock')) $('bid-lock').textContent = fmt(repay, 18, 2) + ' mUSD';
  const expiredNoBids = !anyBid && !closed && !settled && Math.floor(Date.now() / 1000) >= Number(deadline);
  if ($('fallback-btn')) {
    $('fallback-btn').disabled = !expiredNoBids;
    $('fallback-btn').onclick = () => approveThen(repay, 'fallbackLiquidate', 'liquidation at the full bonus');
  }
  paintDeposit(settled);
}
async function paintDeposit(settled) {
  if (!$('a-deposit')) return;
  if (!account) { $('a-deposit').textContent = 'connect a wallet'; $('withdraw-btn').disabled = true; return; }
  try {
    const d = await publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'deposits', args: [auctionId, account] });
    $('a-deposit').textContent = fmt(d, 18, 2) + ' mUSD';
    $('withdraw-btn').disabled = !(settled && d > 0n);
    $('withdraw-btn').onclick = () => doTx('withdrawDeposit', [auctionId], 'withdrawDeposit');
  } catch { $('a-deposit').textContent = '·'; $('withdraw-btn').disabled = true; }
}
// Approve the auction for the repay amount if needed, then call fn.
async function ensureAuctionAllowance(amount, msgId) {
  const bal = await publicClient.readContract({ address: CONFIG.musd, abi: ABIS.erc20, functionName: 'balanceOf', args: [account] });
  if (bal < amount) throw new Error('You need ' + fmt(amount, 18, 2) + ' mUSD to lock. Use "Mint 1,000 mUSD" first.');
  const allowance = await publicClient.readContract({ address: CONFIG.musd, abi: ABIS.erc20, functionName: 'allowance', args: [account, CONFIG.auction] });
  if (allowance >= amount) return;
  msg(msgId, 'Approving the auction to lock ' + fmt(amount, 18, 2) + ' mUSD…');
  const h = await walletFor(account).writeContract({ address: CONFIG.musd, abi: ABIS.erc20, functionName: 'approve', args: [CONFIG.auction, amount] });
  await publicClient.waitForTransactionReceipt({ hash: h });
}
async function approveThen(amount, fn, label) {
  if (needWallet()) return;
  try { await ensureAuctionAllowance(amount, 'a-msg'); } catch (e) { msg('a-msg', (e.shortMessage || e.message || String(e)).slice(0, 200), 'err'); return; }
  await doTx(fn, [auctionId], label);
}
function updateBidUI(a) {
  const [, , maxGiveBack, deadline, closed, settled] = a;
  const open = !closed && !settled && Math.floor(Date.now() / 1000) < Number(deadline);
  $('bid-btn').disabled = !account || !open;
  $('bid-btn').textContent = !account ? 'Connect a wallet to bid' : (open ? 'Encrypt and submit sealed bid' : 'Bidding closed');
  const amt = Number($('bid-amt').value || 0);
  $('bid-keep').textContent = amt > 0 ? (Number(formatUnits(maxGiveBack, 18)) - amt).toFixed(2) + ' mUSD' : '·';
}
$('bid-amt').addEventListener('input', () => lastAuction && updateBidUI(lastAuction));
if ($('bid-max-btn')) $('bid-max-btn').addEventListener('click', () => { if (lastAuction) { $('bid-amt').value = formatUnits(lastAuction[2], 18); updateBidUI(lastAuction); } });

// ── market actions ───────────────────────────────────────
const ACTS = {
  depositCollateral: { label: 'Deposit TSLAB', unit: 'TSLAB', token: 'tslab' },
  borrow: { label: 'Borrow mUSD', unit: 'mUSD', token: 'musd' },
  repay: { label: 'Repay mUSD', unit: 'mUSD', token: 'musd' },
  depositSupply: { label: 'Supply mUSD', unit: 'mUSD', token: 'musd' },
  withdrawCollateral: { label: 'Withdraw TSLAB', unit: 'TSLAB', token: 'tslab' },
  withdrawSupply: { label: 'Withdraw supplied mUSD', unit: 'mUSD', token: 'musd' },
};
// Actions that send tokens to you: no approval needed.
const NO_APPROVAL = new Set(['borrow', 'withdrawCollateral', 'withdrawSupply']);
const readPool = (functionName) => publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName, args: [account] });
let currentAct = 'depositCollateral';
document.querySelectorAll('#seg-action [data-act], #seg-action-2 [data-act]').forEach((b) => b.addEventListener('click', () => {
  currentAct = b.dataset.act;
  document.querySelectorAll('#seg-action [data-act], #seg-action-2 [data-act]').forEach((x) => x.classList.toggle('on', x === b));
  updateActionUI();
}));
function updateActionUI() {
  const a = ACTS[currentAct];
  $('amt-label').textContent = a.label;
  $('amt-unit').textContent = a.unit;
  $('act-btn').textContent = account ? a.label : 'Connect a wallet to continue';
  $('act-btn').disabled = !account;
  if (account) {
    const src = a.token === 'tslab' ? $('p-wallet-tslab') : $('p-wallet-musd');
    $('amt-bal').textContent = 'Wallet: ' + (src ? src.textContent : '·');
    const showing = { withdrawCollateral: ['collateralOf', 'Deposited: ', ' TSLAB'], withdrawSupply: ['suppliedOf', 'Supplied: ', ' mUSD'] }[currentAct];
    if (showing) {
      $('amt-bal').textContent = showing[1] + '…';
      readPool(showing[0]).then((v) => { if ({ collateralOf: 'withdrawCollateral', suppliedOf: 'withdrawSupply' }[showing[0]] === currentAct) $('amt-bal').textContent = showing[1] + fmt(v, 18, 4) + showing[2]; }).catch(() => {});
    }
    if (currentAct === 'borrow') {
      $('amt-bal').textContent = 'You can borrow: …';
      publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'maxBorrow', args: [account] })
        .then((m) => { if (currentAct === 'borrow') $('amt-bal').textContent = 'You can borrow: ' + fmt(m, 18, 2) + ' mUSD'; })
        .catch(() => {});
    }
  }
}
// MAX: deposit/supply = wallet balance; borrow = what the pool still lets you borrow;
// repay = the smaller of your debt and your mUSD balance.
async function maxAmount(act) {
  const token = ACTS[act].token === 'tslab' ? CONFIG.tslab : CONFIG.musd;
  const bal = () => publicClient.readContract({ address: token, abi: ABIS.erc20, functionName: 'balanceOf', args: [account] });
  if (act === 'borrow') {
    const m = await publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'maxBorrow', args: [account] });
    return (m * 999n) / 1000n; // a hair under the limit: interest accrues between reading and sending
  }
  if (act === 'withdrawSupply') return readPool('suppliedOf');
  if (act === 'withdrawCollateral') {
    // Keep the loan healthy: collateral value x 70% must still cover the debt.
    const [coll, value, debt] = await Promise.all([readPool('collateralOf'), readPool('collateralValueOf'), readPool('debtOf')]);
    if (debt === 0n) return coll;
    if (value === 0n) return 0n;
    const keep = (coll * debt * 10000n) / (value * 7000n);
    return keep >= coll ? 0n : ((coll - keep) * 995n) / 1000n;
  }
  if (act === 'repay') {
    const [d, b] = await Promise.all([
      publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'debtOf', args: [account] }),
      bal(),
    ]);
    return d < b ? d : b;
  }
  return bal();
}
// withdrawSupply takes pool shares; turn the mUSD amount into shares (all of them if it covers the whole balance).
async function sharesFor(amount) {
  const [shares, supplied] = await Promise.all([readPool('supplyShares'), readPool('suppliedOf')]);
  if (supplied === 0n) throw new Error('You have no mUSD supplied.');
  return amount >= supplied ? shares : (amount * shares) / supplied;
}
$('max-btn').addEventListener('click', async () => {
  if (!account) { const a = ACTS[currentAct]; const src = a.token === 'tslab' ? $('p-wallet-tslab') : $('p-wallet-musd'); $('amt').value = (src?.textContent || '').replace(/[^0-9.]/g, ''); return; }
  try {
    const v = await maxAmount(currentAct);
    const s = formatUnits(v, 18);
    $('amt').value = s.includes('.') ? s.slice(0, s.indexOf('.') + 5).replace(/\.?0+$/, '') : s;
    if (currentAct === 'borrow' && v === 0n) msg('act-msg', 'Nothing to borrow yet: deposit TSLAB first (you can borrow up to 60% of its value).', 'err');
  } catch (e) { msg('act-msg', 'Could not read the max: ' + (e.shortMessage || e.message), 'err'); }
});
$('act-btn').addEventListener('click', async () => {
  if (needWallet()) return;
  const a = ACTS[currentAct];
  const val = $('amt').value.trim();
  if (!val || Number(val) <= 0) { msg('act-msg', 'Enter an amount.', 'err'); return; }
  const amount = parseUnits(val, 18);
  const wallet = walletFor(account);
  try {
    const token = a.token === 'tslab' ? CONFIG.tslab : CONFIG.musd;
    const tAbi = a.token === 'tslab' ? ABIS.tslab : ABIS.erc20;
    // Borrowing sends tokens to you, so it needs no approval.
    const allow = NO_APPROVAL.has(currentAct) ? amount : await publicClient.readContract({ address: token, abi: tAbi, functionName: 'allowance', args: [account, CONFIG.pool] });
    if (allow < amount) {
      msg('act-msg', 'Approving ' + a.unit + '…');
      const h1 = await wallet.writeContract({ address: token, abi: tAbi, functionName: 'approve', args: [CONFIG.pool, amount] });
      await publicClient.waitForTransactionReceipt({ hash: h1 });
    }
    msg('act-msg', 'Sending ' + a.label + '…');
    const h = await wallet.writeContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: currentAct, args: [currentAct === 'withdrawSupply' ? await sharesFor(amount) : amount] });
    const r = await publicClient.waitForTransactionReceipt({ hash: h });
    msg('act-msg', (r.status === 'success' ? 'Done: ' : 'Failed: ') + a.label + ' tx ' + h.slice(0, 12) + '…', r.status === 'success' ? 'ok' : 'err');
    $('amt').value = '';
    await refresh();
  } catch (e) { msg('act-msg', (e.shortMessage || e.message || String(e)).slice(0, 200), 'err'); }
});
$('faucet-btn').addEventListener('click', async () => {
  if (needWallet()) return;
  try {
    const wallet = walletFor(account);
    const h = await wallet.writeContract({ address: CONFIG.tslab, abi: ABIS.tslab, functionName: 'faucet', args: [parseUnits('10', 18)] });
    await publicClient.waitForTransactionReceipt({ hash: h });
    msg('act-msg', 'Took 10 TSLAB from Venus faucet: ' + h.slice(0, 12) + '…', 'ok');
    await refresh();
  } catch (e) { msg('act-msg', (e.shortMessage || e.message || String(e)).slice(0, 200), 'err'); }
});
$('mint-btn').addEventListener('click', async () => {
  if (needWallet()) return;
  try {
    const wallet = walletFor(account);
    const h = await wallet.writeContract({ address: CONFIG.musd, abi: ABIS.erc20, functionName: 'mint', args: [account, parseUnits('1000', 18)] });
    await publicClient.waitForTransactionReceipt({ hash: h });
    msg('bid-msg', 'Minted 1,000 mUSD: ' + h.slice(0, 12) + '…', 'ok');
    await refresh();
  } catch (e) { msg('bid-msg', (e.shortMessage || e.message || String(e)).slice(0, 200), 'err'); }
});

// ── sealed bid (browser FHEVM SDK) ───────────────────────
$('bid-btn').addEventListener('click', async () => {
  if (needWallet()) return;
  const val = $('bid-amt').value.trim();
  if (!val || Number(val) <= 0) { msg('bid-msg', 'Enter a give-back amount.', 'err'); return; }
  const giveBack = parseUnits(val, 18);
  try {
    if (lastAuction) await ensureAuctionAllowance(lastAuction[1], 'bid-msg');
    msg('bid-msg', 'Loading Zama FHEVM SDK in your browser (first time can take a minute)…');
    const { createFhevmClient, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } = await import('https://esm.sh/@fhevm/sdk@0.14.9/viem');
    const { bscTestnet: fhevmBscTestnet, sepolia: fhevmSepolia } = await import('https://esm.sh/@fhevm/sdk@0.14.9/chains');
    const { createPublicClient, http } = await import('https://esm.sh/viem@2.45.3');
    if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
    const sep = createPublicClient({ transport: http('https://ethereum-sepolia-rpc.publicnode.com') });
    const fhevm = createFhevmClient({ publicClient, chain: fhevmBscTestnet, options: { keyVerification: { chain: fhevmSepolia, client: sep } } });
    await fhevm.ready;
    msg('bid-msg', 'Encrypting your bid…');
    const { encryptedValues, inputProof } = await fhevm.encryptValues({ values: [{ type: 'euint128', value: giveBack }], contractAddress: CONFIG.auction, userAddress: account });
    const wallet = walletFor(account);
    msg('bid-msg', 'Submitting encrypted bid…');
    const h = await wallet.writeContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'submitBid', args: [auctionId, encryptedValues[0], inputProof] });
    const r = await publicClient.waitForTransactionReceipt({ hash: h });
    msg('bid-msg', r.status === 'success' ? 'Sealed bid submitted. Nobody can read it. tx ' + h.slice(0, 12) + '…' : 'Bid failed', r.status === 'success' ? 'ok' : 'err');
    await refresh();
  } catch (e) { msg('bid-msg', (e.shortMessage || e.message || String(e)).slice(0, 240), 'err'); }
});

async function doTx(fn, args, label) {
  if (needWallet()) return;
  try {
    const wallet = walletFor(account);
    msg('a-msg', 'Sending ' + label + '…');
    const h = await wallet.writeContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: fn, args });
    const r = await publicClient.waitForTransactionReceipt({ hash: h });
    msg('a-msg', r.status === 'success' ? label + ' done: ' + h.slice(0, 12) + '…' : label + ' failed', r.status === 'success' ? 'ok' : 'err');
    await refresh();
  } catch (e) { msg('a-msg', (e.shortMessage || e.message || String(e)).slice(0, 200), 'err'); }
}


// ── demo keeper ──────────────────────────────────────────
async function pollDemo() {
  try {
    const r = await fetch(KEEPER + '/status');
    const j = await r.json();
    $('demo-state').textContent = j.state || 'idle';
    if (j.msg) msg('demo-msg', j.msg + (j.auctionId ? ` · auction #${j.auctionId}` : ''), j.state === 'error' ? 'err' : (j.state === 'settled' || j.state === 'closed' ? 'ok' : ''));
  } catch (e) { $('demo-state').textContent = 'keeper offline'; }
}
const demoBtn = $('demo-btn');
if (demoBtn) {
  demoBtn.addEventListener('click', async () => {
    try {
      msg('demo-msg', 'Starting the demo on BNB Chain testnet…');
      const r = await fetch(KEEPER + '/demo', { method: 'POST' });
      const j = await r.json();
      $('demo-state').textContent = j.state || 'working';
      msg('demo-msg', j.msg || 'demo started', '');
      if (j.state === 'working') pollDemo();
    } catch (e) { msg('demo-msg', 'Keeper not running. Start it with: node scripts/keeper.mjs', 'err'); }
  });
  setInterval(pollDemo, 8000);
}

// ── verify list ──────────────────────────────────────────
const TXS = [
  ['Alice takes 10 TSLAB from Venus faucet', '0x43be06e64787fef5e3c043a992404d322d7dac18c1df79426f4e0dac4bfb06f1'],
  ['Alice deposits 10 TSLAB collateral', '0xf86ac4366f94ceab0752e8e2a21a799b419f3e6369eeeff61f96ae7965235e3c'],
  ['Alice borrows 2,000 mUSD', '0x0035ee0cf7f8a6a14e8081bb1360baabd3c7f9cd5c28f4730b3f1c8710ea6615'],
  ['Price falls 40% ($400 → $240, demo drill)', '0xe8b65fad42c231c25b2d7ab9af4ef9e9b57c1d4c136456ee9eb86e341862afac'],
  ['openAuction(Alice)', '0x36ef6206a7bf86315029c7a67d3ac246142279c0c586f3fc1adce2cfc8f36566'],
  ["Bob's sealed bid (encrypted)", '0xca0db950fd681ae83e4278969cff3d83a69a26e52b3db762ce10272ede0026e2'],
  ["Carol's sealed bid (encrypted)", '0x1a1f9ce94a6b25e3c48147ab75d4a4278770f05719947bb92ef1b601c7e8d5d0'],
  ['close: only the winner becomes public', '0x080b45c623baa2da4e8e83da2c4a7b166d27c0afb0aa089ac6392aec2f2bbca1'],
  ['settle: Alice gets the 70 mUSD give-back', '0x0d1644daf2a92d0471a5cce5f96620f17af2838a947dd52ed2e0c4fe8d968573'],
  ["Bob takes his deposit back (lost)", '0x15c85c1fe21131c0970cc744abd6f4d8919d4f798902358f74d8c928bd5034bd'],
];
$('tx-body').innerHTML = TXS.map(([l, h]) => `<div class="tx-row"><span>${l}</span><a target="_blank" rel="noreferrer" href="${txLink(h)}">${h.slice(0, 22)}…</a></div>`).join('');

refresh();
