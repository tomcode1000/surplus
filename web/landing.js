import { CONFIG, ABIS, publicClient, fmt, fmtUsd, short, initTheme } from './shared.js';

initTheme();

const $ = (id) => document.getElementById(id);
const now = () => Math.floor(Date.now() / 1000);

async function readAll() {
  const [supplied, borrowed, collateral, health, price, drill, auction] = await Promise.all([
    publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'suppliedOf', args: [CONFIG.dave] }),
    publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'debtOf', args: [CONFIG.alice] }),
    publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'collateralOf', args: [CONFIG.alice] }),
    publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'healthFactor', args: [CONFIG.alice] }),
    publicClient.readContract({ address: CONFIG.priceSource, abi: ABIS.price, functionName: 'price' }),
    publicClient.readContract({ address: CONFIG.priceSource, abi: ABIS.price, functionName: 'drillBps' }),
    publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'getAuction', args: [1n] }),
  ]);
  return { supplied, borrowed, collateral, health, price, drill, auction };
}

function auctionState(a) {
  const [borrower, repay, maxGiveBack, deadline, closed, settled, anyBid, , , winner, winningBid] = a;
  if (settled) return { key: 'settled', label: 'Settled', cls: 'good' };
  if (closed) return { key: 'closed', label: 'Winner revealed', cls: 'good' };
  if (anyBid && now() < Number(deadline)) return { key: 'bidding', label: 'Bidding open', cls: 'warn' };
  if (!anyBid && now() >= Number(deadline)) return { key: 'expired', label: 'Expired — no bids', cls: 'bad' };
  return { key: 'open', label: 'Open', cls: 'warn' };
}

function paintHero(d) {
  const [borrower, repay, maxGiveBack, deadline, closed, settled, anyBid, bestBidHandle, bestBidderHandle, winner, winningBid] = d.auction;
  const st = auctionState(d.auction);
  $('hero-state').textContent = st.label;
  $('hero-state').className = 'tag ' + st.cls;
  const rows = [];
  const cipher = (h) => (h && h !== '0x' + '0'.repeat(64) ? h.slice(0, 10) + '…' + h.slice(-6) : '0x…');
  rows.push(`<div class="bid-row"><span class="who"><span class="avatar" style="background:#5b8cff">B</span>Bob</span><span class="cipher">sealed bid · ${cipher(bestBidHandle)}</span></div>`);
  rows.push(`<div class="bid-row"><span class="who"><span class="avatar" style="background:#8b5cf6">C</span>Carol</span><span class="cipher">sealed bid · ${cipher(bestBidderHandle)}</span></div>`);
  if (settled) {
    rows.push(`<div class="bid-row"><span class="who"><span class="avatar" style="background:#34d399">✓</span>Winner</span><span>${short(winner)} · give-back ${fmt(winningBid)} mUSD</span></div>`);
  } else if (closed) {
    rows.push(`<div class="bid-row"><span class="who"><span class="avatar" style="background:#34d399">✓</span>Revealed</span><span>winning bid + winner handles public</span></div>`);
  } else {
    rows.push(`<div class="bid-row"><span class="who"><span class="avatar" style="background:#5c5c68">?</span>Winner</span><span class="cipher">hidden until close</span></div>`);
  }
  $('hero-rows').innerHTML = rows.join('');
  $('hero-keep').textContent = settled ? fmt(winningBid) + ' mUSD' : (closed ? 'revealed' : 'hidden');
}

function paintStats(d) {
  $('s-supplied').textContent = fmtUsd(d.supplied);
  $('s-borrowed').textContent = fmtUsd(d.borrowed);
  $('s-price').textContent = '$' + fmt(d.price, 18, 0) + (Number(d.drill) < 10000 ? ` (${Number(d.drill) / 100}%)` : '');
  const h = Number(d.health) / 1e18;
  $('s-health').textContent = h > 1e6 ? '∞' : h.toFixed(2);
  $('s-health-sub').textContent = h < 1 ? 'below 1 — liquidatable' : 'below 1 = liquidatable';
  $('s-health').style.color = h < 1 ? 'var(--bad)' : '';
}

function paintTable(d) {
  const [borrower, repay, maxGiveBack, deadline, closed, settled, anyBid, , , winner, winningBid] = d.auction;
  const st = auctionState(d.auction);
  $('t-id').textContent = '#1';
  $('t-repay').textContent = fmt(repay, 18, 2) + ' mUSD';
  $('t-max').textContent = fmt(maxGiveBack, 18, 2) + ' mUSD';
  $('t-state').textContent = st.label;
  const rows = [];
  if (settled) {
    rows.push(`<tr><td><div class="asset"><span class="tok" style="background:linear-gradient(135deg,#5b8cff,#8b5cf6)">C</span><div><b>Carol</b><small>${short(winner)}</small></div></div></td><td><b>${fmt(winningBid, 18, 2)} mUSD</b></td><td>yes — winner, after close</td><td><span class="tag good">Won</span></td></tr>`);
    rows.push(`<tr><td><div class="asset"><span class="tok" style="background:#23232c">B</span><div><b>Bob</b><small>${short(CONFIG.bob)}</small></div></div></td><td class="cipher">encrypted</td><td><b>never</b> — not stored, not decryptable</td><td><span class="tag">Lost</span></td></tr>`);
  } else {
    rows.push(`<tr><td><div class="asset"><span class="tok" style="background:linear-gradient(135deg,#5b8cff,#8b5cf6)">B</span><div><b>Bob</b><small>${short(CONFIG.bob)}</small></div></div></td><td class="cipher">encrypted</td><td>no — sealed</td><td><span class="tag warn">${anyBid ? 'Bid in' : 'Waiting'}</span></td></tr>`);
    rows.push(`<tr><td><div class="asset"><span class="tok" style="background:linear-gradient(135deg,#8b5cf6,#5b8cff)">C</span><div><b>Carol</b><small>${short(CONFIG.carol)}</small></div></div></td><td class="cipher">encrypted</td><td>no — sealed</td><td><span class="tag warn">${anyBid ? 'Bid in' : 'Waiting'}</span></td></tr>`);
  }
  $('t-bids').innerHTML = rows.join('');
}

async function refresh() {
  try {
    const d = await readAll();
    paintHero(d);
    paintStats(d);
    paintTable(d);
  } catch (e) {
    console.error(e);
    $('hero-state').textContent = 'RPC error';
  }
}
refresh();
setInterval(refresh, 15000);
