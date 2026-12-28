import { sealedBids, nameOf, CONFIG, ABIS, publicClient, fmt, short, initTheme, connectWallet, walletFor, txLink, parseUnits, formatUnits, addrLink, paintIcons } from './shared.js?v=20261228b';

initTheme();
paintIcons();
const $ = (id) => document.getElementById(id);
let account = null;
let auctionId = 1n;
let auctionTotal = 0n;
let pinned = null; // an auction the visitor stepped to; null follows the newest
// On the hosted site the keeper sits behind the same address at /keeper; locally it runs on port 8787.
const LOCAL = ['127.0.0.1', 'localhost'].includes(location.hostname);
const KEEPER = localStorage.getItem('surplus-keeper') || (LOCAL ? 'http://127.0.0.1:8787' : `${location.origin}/keeper`);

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
      pickAuction(),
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
const getAuction = (id) => publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'getAuction', args: [id] });
// Show the newest auction while it is live or finished. If the newest was left half-way (nobody closed or
// settled it), fall back to the latest settled one, so a visitor always lands on a complete run.
async function pickAuction() {
  const count = await publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'auctionCount' });
  auctionTotal = count;
  if (pinned && pinned <= count) { auctionId = pinned; return getAuction(pinned); }
  if (count === 0n) { auctionId = 1n; return getAuction(1n); }
  const now = Math.floor(Date.now() / 1000);
  for (let id = count; id >= 1n && id > count - 6n; id--) {
    const a = await getAuction(id);
    const live = !a[5] && now < Number(a[3]) + 1800; // not settled, within 30 min of its deadline
    if (a[5] || live || id === 1n) { auctionId = id; return a; }
  }
  auctionId = count;
  return getAuction(count);
}
function stepTo(id) { pinned = id; refresh(); }
$('a-prev').onclick = () => { if (auctionId > 1n) stepTo(auctionId - 1n); };
$('a-next').onclick = () => { if (auctionId < auctionTotal) stepTo(auctionId + 1n); };
$('a-latest').onclick = () => { pinned = null; refresh(); };

// The sealed bids as they are on chain. Once bidding has ended they cannot change, so read them once.
const bidCache = new Map();
let bidsPending = false;
function paintBids(a) {
  const el = $('bid-list');
  const c = bidCache.get(String(auctionId));
  const [, , , , closed, settled, anyBid, , , winner] = a;
  if (!anyBid) { el.innerHTML = '<div class="muted">No bids yet.</div>'; return; }
  if (!c) return;
  if (!c.rows) { el.innerHTML = '<div class="muted">The public RPC refused the log query; the bids are on BscScan under the auction contract.</div>'; return; }
  el.innerHTML = c.rows.map((b) => {
    const name = nameOf(b.bidder) || 'Bidder';
    const won = settled && winner && winner.toLowerCase() === b.bidder.toLowerCase();
    const tag = settled ? (won ? '<span class="tag won">won · paid encrypted</span>' : '<span class="tag">lost · never decrypted</span>')
      : closed ? '<span class="tag">sealed · winner being revealed</span>' : '<span class="tag">sealed</span>';
    const h = b.handle ? b.handle.slice(0, 18) + '…' + b.handle.slice(-8) : 'encrypted input';
    return `<div class="bid-row"><div class="who"><b>${name}</b><small><a href="${addrLink(b.bidder)}" target="_blank" rel="noreferrer">${short(b.bidder)}</a></small></div>`
      + `<div class="h">${h} · <a href="${txLink(b.tx)}" target="_blank" rel="noreferrer">tx ↗</a></div>${tag}</div>`;
  }).join('');
}
function loadBids(a) {
  const key = String(auctionId);
  const ended = Math.floor(Date.now() / 1000) >= Number(a[3]);
  const c = bidCache.get(key);
  if (!a[6] || bidsPending || (c && c.final)) { paintBids(a); return; }
  bidsPending = true;
  sealedBids(auctionId, a[3]).then((rows) => {
    bidCache.set(key, { rows, final: ended && !!rows });
    if (rows) { bidCounts.set(key, rows.length); if (String(auctionId) === key) $('a-bids').textContent = rows.length + ' sealed'; }
    if (String(auctionId) === key) paintBids(lastAuction || a);
  }).finally(() => { bidsPending = false; });
  paintBids(a);
}

// What the borrower gets back here, next to what a Venus liquidation pays them (nothing).
function paintCompare(a, paid) {
  const [, , maxGiveBack, , , settled] = a;
  const run = CONFIG.runs[String(auctionId)];
  $('cmp-title').textContent = 'Auction #' + auctionId + ', today vs Surplus';
  $('cmp-bonus').textContent = fmt(maxGiveBack, 18, 0) + ' cUSDC';
  if (paid && run) {
    const pct = Math.round((Number(run.decrypted) * 1e18 / Number(maxGiveBack)) * 100);
    $('cmp-surplus').textContent = run.decrypted + ' cUSDC';
    $('cmp-surplus-s').textContent = pct + '% of the bonus back, paid encrypted. Only the borrower\'s key can read it: ' + run.borrowerName + ' decrypted ' + run.decrypted + ' cUSDC.';
  } else if (paid) {
    $('cmp-surplus').textContent = 'paid, encrypted';
    $('cmp-surplus-s').textContent = 'the best sealed bid was paid to the borrower in cUSDC; only the borrower and the winner can read the amount';
  } else if (settled) {
    $('cmp-surplus').textContent = '0 cUSDC';
    $('cmp-surplus-s').textContent = 'nobody bid, so the loan was liquidated at the full bonus, the same as today';
  } else {
    $('cmp-surplus').textContent = 'sealed';
    $('cmp-surplus-s').textContent = 'at settlement the best sealed bid, up to ' + fmt(maxGiveBack, 18, 0) + ' cUSDC, is paid to the borrower';
  }
}
let lastAuction = null;
const bidCounts = new Map();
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
  const [, repay, maxGiveBack, deadline, closed, settled, anyBid, bidH, winH, winner, giveBackH] = a;
  const ZERO = '0x' + '0'.repeat(64);
  const paid = settled && giveBackH && giveBackH !== ZERO;
  $('a-state').textContent = auctionState(a);
  $('a-repay-big').textContent = fmt(repay, 18, 0) + ' mUSD';
  $('a-repay').textContent = fmt(repay, 18, 2) + ' mUSD · 50% close factor';
  $('a-max-big').textContent = fmt(maxGiveBack, 18, 0) + ' cUSDC';
  $('a-max').textContent = fmt(maxGiveBack, 18, 2) + ' cUSDC · 10% bonus, paid in cUSDC';
  const cached = bidCounts.get(String(auctionId));
  $('a-bids').textContent = !anyBid ? '0' : cached ? cached + ' sealed' : 'sealed';
  $('a-deadline').textContent = new Date(Number(deadline) * 1000).toLocaleString();
  $('a-bidh').textContent = bidH ? bidH.slice(0, 14) + '…' : '·';
  $('a-win').textContent = winH ? winH.slice(0, 14) + '…' : '·';
  $('a-winner').textContent = settled ? short(winner) : (closed ? 'revealed, settle pending' : 'hidden');
  $('a-winning').textContent = paid ? 'encrypted (handle ' + giveBackH.slice(0, 10) + '…)' : (settled ? 'none paid' : 'sealed');
  const demo = CONFIG.runs[String(auctionId)] || null;
  $('a-keep').textContent = paid ? (demo ? demo.decrypted + ' cUSDC, decrypted by ' + demo.borrowerName + ' (' + Math.round((Number(demo.decrypted) * 1e18 / Number(maxGiveBack)) * 100) + '% of the bonus)' : 'paid in cUSDC, readable only by the borrower and the winner') : '·';
  if ($('decrypt-btn')) $('decrypt-btn').disabled = !paid;
  if ($('a-losing')) $('a-losing').textContent = closed || settled ? 'never revealed' : 'sealed';
  $('bid-max').textContent = fmt(maxGiveBack / 10n ** 12n, 6, 2) + ' cUSDC';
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
  $('a-pos').textContent = '#' + auctionId + ' of ' + (auctionTotal || 1n);
  $('a-prev').disabled = auctionId <= 1n;
  $('a-next').disabled = auctionId >= auctionTotal;
  $('a-latest').classList.toggle('hide', !pinned || pinned === auctionTotal);
  paintCompare(a, paid);
  loadBids(a);
  paintDeposit(settled);
}
async function paintDeposit(settled) {
  if (!$('a-deposit')) return;
  if (!account) { $('a-deposit').textContent = 'connect a wallet'; $('withdraw-btn').disabled = true; return; }
  try {
    const [d, escrow] = await Promise.all([
      publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'deposits', args: [auctionId, account] }),
      publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'hasEscrow', args: [auctionId, account] }),
    ]);
    $('a-deposit').textContent = fmt(d, 18, 2) + ' mUSD' + (escrow ? ' + cUSDC escrow (encrypted)' : '');
    $('withdraw-btn').disabled = !(settled && (d > 0n || escrow));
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
// The give-back is escrowed in Zama's cUSDC: the auction must be an operator of the bidder's cUSDC.
async function ensureCusdcOperator(msgId) {
  const ok = await publicClient.readContract({ address: CONFIG.cusdc, abi: ABIS.cusdc, functionName: 'isOperator', args: [account, CONFIG.auction] });
  if (ok) return;
  msg(msgId, 'Letting the auction escrow your cUSDC (one time)…');
  const h = await walletFor(account).writeContract({ address: CONFIG.cusdc, abi: ABIS.cusdc, functionName: 'setOperator', args: [CONFIG.auction, 2 ** 47] });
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
  $('bid-keep').textContent = amt > 0 ? Math.max(0, Number(formatUnits(maxGiveBack, 18)) - amt).toFixed(2) + ' cUSDC' : '·';
}
$('bid-amt').addEventListener('input', () => lastAuction && updateBidUI(lastAuction));
if ($('bid-max-btn')) $('bid-max-btn').addEventListener('click', () => { if (lastAuction) { $('bid-amt').value = formatUnits(lastAuction[2] / 10n ** 12n, 6); updateBidUI(lastAuction); } });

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
if ($('cusdc-btn')) $('cusdc-btn').addEventListener('click', async () => {
  if (needWallet()) return;
  try {
    const wallet = walletFor(account);
    const amount = parseUnits('200', 6);
    msg('bid-msg', 'Minting 200 test USDC (Zama USDCMock)…');
    let h = await wallet.writeContract({ address: CONFIG.usdc, abi: ABIS.erc20, functionName: 'mint', args: [account, amount] });
    await publicClient.waitForTransactionReceipt({ hash: h });
    msg('bid-msg', 'Approving the cUSDC wrapper…');
    h = await wallet.writeContract({ address: CONFIG.usdc, abi: ABIS.erc20, functionName: 'approve', args: [CONFIG.cusdc, amount] });
    await publicClient.waitForTransactionReceipt({ hash: h });
    msg('bid-msg', 'Wrapping into confidential cUSDC…');
    h = await wallet.writeContract({ address: CONFIG.cusdc, abi: ABIS.cusdc, functionName: 'wrap', args: [account, amount] });
    await publicClient.waitForTransactionReceipt({ hash: h });
    msg('bid-msg', 'You hold 200 more cUSDC. Its balance is encrypted: only you can read it.', 'ok');
  } catch (e) { msg('bid-msg', (e.shortMessage || e.message || String(e)).slice(0, 200), 'err'); }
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
  const giveBack = parseUnits(val, 6); // cUSDC units
  try {
    if (lastAuction) await ensureAuctionAllowance(lastAuction[1], 'bid-msg');
    await ensureCusdcOperator('bid-msg');
    msg('bid-msg', 'Loading Zama FHEVM SDK in your browser (first time can take a minute)…');
    const fhevm = await loadFhevm();
    msg('bid-msg', 'Encrypting your bid…');
    const { encryptedValues, inputProof } = await fhevm.encryptValues({ values: [{ type: 'euint64', value: giveBack }], contractAddress: CONFIG.auction, userAddress: account });
    const wallet = walletFor(account);
    msg('bid-msg', 'Submitting encrypted bid…');
    const h = await wallet.writeContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'submitBid', args: [auctionId, encryptedValues[0], inputProof] });
    const r = await publicClient.waitForTransactionReceipt({ hash: h });
    msg('bid-msg', r.status === 'success' ? 'Sealed bid submitted. Nobody can read it. tx ' + h.slice(0, 12) + '…' : 'Bid failed', r.status === 'success' ? 'ok' : 'err');
    await refresh();
  } catch (e) { msg('bid-msg', (e.shortMessage || e.message || String(e)).slice(0, 240), 'err'); }
});

// Zama's FHEVM SDK, loaded once in the browser.
let fhevmClient = null;
async function loadFhevm() {
  if (fhevmClient) return fhevmClient;
  const { createFhevmClient, setFhevmRuntimeConfig, hasFhevmRuntimeConfig } = await import('https://esm.sh/@fhevm/sdk@0.14.9/viem');
  const { bscTestnet: fhevmBscTestnet, sepolia: fhevmSepolia } = await import('https://esm.sh/@fhevm/sdk@0.14.9/chains');
  const { createPublicClient, http } = await import('https://esm.sh/viem@2.45.3');
  if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({});
  const sep = createPublicClient({ transport: http('https://ethereum-sepolia-rpc.publicnode.com') });
  const c = createFhevmClient({ publicClient, chain: fhevmBscTestnet, options: { keyVerification: { chain: fhevmSepolia, client: sep } } });
  await c.ready;
  fhevmClient = c;
  return c;
}

// Decrypt the give-back with your own wallet: works only for the borrower and the winner.
if ($('decrypt-btn')) $('decrypt-btn').addEventListener('click', async () => {
  if (needWallet() || !lastAuction) return;
  try {
    msg('a-msg', 'Loading Zama FHEVM SDK…');
    const fhevm = await loadFhevm();
    const transportKeyPair = await fhevm.generateTransportKeyPair();
    msg('a-msg', 'Sign the decryption permit in your wallet (no transaction, no gas)…');
    const signedPermit = await fhevm.signDecryptionPermit({
      contractAddresses: [CONFIG.auction],
      // dated by the chain, not this computer's clock: Zama's relayer refuses a permit that starts in the future
      startTimestamp: Number((await publicClient.getBlock()).timestamp) - 120,
      durationSeconds: 86400,
      signerAddress: account,
      signer: walletFor(account),
      transportKeyPair,
    });
    msg('a-msg', 'Asking Zama\'s KMS to re-encrypt it for your key…');
    const [v] = await fhevm.decryptValues({ encryptedValues: [lastAuction[10]], contractAddress: CONFIG.auction, transportKeyPair, signedPermit });
    msg('a-msg', 'Decrypted with your key: ' + fmt(BigInt(v.value), 6, 2) + ' cUSDC. Nobody else can see this number.', 'ok');
  } catch (e) {
    msg('a-msg', 'Not readable with this wallet. Only the borrower and the winner can decrypt it. (' + (e.shortMessage || e.message || String(e)).slice(0, 120) + ')', 'err');
  }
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
      pinned = null;
      msg('demo-msg', 'Starting the demo on BNB Chain testnet…');
      const r = await fetch(KEEPER + '/demo', { method: 'POST' });
      const j = await r.json();
      $('demo-state').textContent = j.state || 'working';
      msg('demo-msg', j.msg || 'demo started', '');
      if (j.state === 'working') pollDemo();
    } catch (e) { msg('demo-msg', LOCAL ? 'Keeper not running. Start it with: node scripts/keeper.mjs' : 'The demo keeper is offline right now. The last live run is on the Auction and Verify pages.', 'err'); }
  });
  setInterval(pollDemo, 8000);
}

// ── verify list ──────────────────────────────────────────
const TXS = [
  ["Alice takes 10 TSLAB from Venus faucet", '0x98690cfd0dc8332895300b671fa8c7cb880b127520031cd9d4b6c63cf7d2936c'],
  ["Alice deposits 10 TSLAB collateral", '0xbff994909d54c72a6ed64565ae057c7291f86271d1f87faa3c9f2c6565ea65e3'],
  ["Alice borrows 2,000 mUSD", '0x0b7e408902d03268203cd23161ab66fa1b50aebc9293631004cbe79a1c77c99d'],
  ["Price falls 40% ($400 \u2192 $240, demo drill)", '0xd5dd6593cbeaf46630e4478cefd48f59f9a5c1689c73453855cfad1cd99c012d'],
  ["openAuction(Alice)", '0x70a5b290f2a32155b7adc179eeb6c809d38157010d24afa4573e31e2ed56ddaa'],
  ["Bob wraps USDC into Zama's confidential cUSDC", '0xb493cfeac8e80b4d821fe28e1fcc32e598f8df9bbb6f7db85243bd58e344c928'],
  ["Bob's sealed bid (encrypted; escrows the bonus in cUSDC)", '0xbf54c9711cb831e8fe621ac8dce249b8489e8544a928369144970cfccf4606d7'],
  ["Carol's sealed bid (encrypted; escrows the bonus in cUSDC)", '0xe0be85f439f034bdb0dab09d0bafc1d16de0d4aa938547b4823e650734b327d9'],
  ["close: only the winner's address becomes public", '0xf79b50b1d79e3164f993a1979ee51bf00d5b59cd5f9ab711ae5638ba710b67ae'],
  ["settle: Alice is paid the give-back in cUSDC, amount encrypted", '0x682c3bac163cadf119fc67325b2038250c1381e3abf33b38a11fd515ed2995ea'],
  ["Bob takes back his deposit and cUSDC escrow (lost)", '0xc2e45879b199fa36c06755afc931c6b0726ccae95d620f0aed81457b015900c2'],
  ["Carol takes back the escrow she did not pay to Alice", '0xd14b4c8187a4c26c0a7ff85006ad4e96589148e92572be60ccf76e263d8d8ee0'],
];
$('tx-body').innerHTML = TXS.map(([l, h]) => `<div class="tx-row"><span>${l}</span><a target="_blank" rel="noreferrer" href="${txLink(h)}">${h.slice(0, 22)}…</a></div>`).join('');

refresh();
