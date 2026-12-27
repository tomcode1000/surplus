import { countBids, CONFIG, ABIS, publicClient, fmt, fmtUsd, short, initTheme, paintIcons, ICONS } from './shared.js?v=20261227c';

initTheme();
paintIcons();
const $ = (id) => document.getElementById(id);
const now = () => Math.floor(Date.now() / 1000);

async function readAll() {
  const [supplied, borrowed, health, price, drill, auction] = await Promise.all([
    publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'suppliedOf', args: [CONFIG.dave] }),
    publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'debtOf', args: [CONFIG.alice] }),
    publicClient.readContract({ address: CONFIG.pool, abi: ABIS.pool, functionName: 'healthFactor', args: [CONFIG.alice] }),
    publicClient.readContract({ address: CONFIG.priceSource, abi: ABIS.price, functionName: 'price' }),
    publicClient.readContract({ address: CONFIG.priceSource, abi: ABIS.price, functionName: 'drillBps' }),
    publicClient.readContract({ address: CONFIG.auction, abi: ABIS.auction, functionName: 'getAuction', args: [1n] }),
  ]);
  return { supplied, borrowed, health, price, drill, auction };
}
function stateOf(a) {
  const [, , , deadline, closed, settled, anyBid] = a;
  if (settled) return 'Settled';
  if (closed) return 'Winner revealed';
  if (anyBid && now() < Number(deadline)) return 'Bidding open';
  if (!anyBid && now() >= Number(deadline)) return 'Expired';
  return 'Open';
}

function paint(d) {
  const [, repay, maxGiveBack, , closed, settled, anyBid, , , winner] = d.auction;
  const st = stateOf(d.auction);
  // The give-back is encrypted on chain. The run record holds what Alice decrypted with her own key.
  const demo = CONFIG.demoRun || null;
  const got = demo ? Number(demo.aliceDecrypted) : 0;
  const pct = demo && maxGiveBack > 0n ? Math.round((got * 1e18 / Number(maxGiveBack)) * 100) : 0;
  const keepText = settled ? (demo ? got + ' cUSDC (' + pct + '% of the bonus)' : 'paid, encrypted') : (closed ? 'winner revealed' : 'hidden');
  $('hero-keep').textContent = keepText;
  if ($('hero-keep-2')) $('hero-keep-2').textContent = keepText;
  $('s-supplied').textContent = fmtUsd(d.supplied);
  $('s-borrowed').textContent = fmtUsd(d.borrowed);
  $('s-price').textContent = '$' + fmt(d.price, 18, 0) + (Number(d.drill) < 10000 ? ` (−${100 - Number(d.drill) / 100}%)` : '');
  const h = Number(d.health) / 1e18;
  $('s-health').textContent = h > 1e6 ? '∞' : h.toFixed(2);
  $('s-health').style.color = h < 1 ? 'var(--bad)' : '';
  $('s-health-sub').textContent = h < 1 ? 'below 1, liquidatable' : 'below 1 = liquidatable';
  $('side-state').innerHTML = '<i></i>' + st;
  $('side-repay').textContent = fmt(repay, 18, 0) + ' mUSD';
  $('side-repay-chip').textContent = fmt(repay, 18, 0);
  $('side-max').textContent = fmt(maxGiveBack, 18, 0) + ' cUSDC';
  $('side-bids').textContent = anyBid ? 'sealed' : '0';
  if (anyBid) countBids(1n, d.auction[3]).then((n) => { if (n) $('side-bids').textContent = n + ' sealed'; });

  paintIcons();
  const rows = [];
  const row = (letter, color, name, addr, bid, seen, status) => `
    <div class="list-row">
      <div class="asset"><span class="tok" style="background:${color}">${letter}</span><div><b>${name}</b><small>${short(addr)}</small></div></div>
      <span class="${bid === 'encrypted' ? 'mono muted' : ''}">${bid === 'encrypted' ? ICONS.lock + ' encrypted' : bid}</span>
      <span class="muted">${seen.includes('never') ? ICONS.eyeOff + ' ' : ''}${seen}</span>
      <span>${status}</span>
      <span class="chev"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="m9 6 6 6-6 6"/></svg></span>
    </div>`;
  if (settled) {
    rows.push(row('C', 'linear-gradient(135deg,#2470ff,#8b5cf6)', 'Carol', winner, 'encrypted', `only Alice and Carol: <b>${got} cUSDC</b> to Alice`, '<span class="chip"><i style="background:var(--good)"></i>Won</span>'));
    rows.push(row('B', '#2a2a2e', 'Bob', CONFIG.bob, 'encrypted', '<b>never</b>: not stored, not decryptable', '<span class="chip">Lost</span>'));
  } else if (closed) {
    rows.push(row('?', 'linear-gradient(135deg,#2470ff,#8b5cf6)', 'Winner (address revealed)', CONFIG.carol, 'encrypted', 'address only, amount stays sealed', '<span class="chip"><i style="background:var(--warn)"></i>Settle pending</span>'));
    rows.push(row('B', '#2a2a2e', 'Bob', CONFIG.bob, 'encrypted', '<b>never</b>: not stored, not decryptable', '<span class="chip">Sealed</span>'));
  } else {
    rows.push(row('B', 'linear-gradient(135deg,#2470ff,#8b5cf6)', 'Bob', CONFIG.bob, 'encrypted', 'no, sealed', `<span class="chip"><i style="background:var(--warn)"></i>${anyBid ? 'Bid in' : 'Waiting'}</span>`));
    rows.push(row('C', 'linear-gradient(135deg,#8b5cf6,#2470ff)', 'Carol', CONFIG.carol, 'encrypted', 'no, sealed', `<span class="chip"><i style="background:var(--warn)"></i>${anyBid ? 'Bid in' : 'Waiting'}</span>`));
  }
  $('t-bids').innerHTML = rows.join('');
}

async function refresh() {
  try { paint(await readAll()); } catch (e) { console.error(e); }
}
refresh();
setInterval(refresh, 15000);
