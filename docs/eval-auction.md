# Offline eval — the auction rule over 300 simulated auctions

Script: `scripts/eval-auction.mjs` (deterministic seed `20261224`). Raw results: `docs/eval-auction.json`.
Rule simulated: the same rule as `LiquidationAuction.sol` — highest give-back wins (strict `>`, first bidder wins ties), only the winning bid and the winner are ever revealed, the borrower receives the winning give-back, the winner keeps the rest of the bonus.

Each auction: a random debt repaid (100 to 5,000 mUSD), a 10% bonus, and 2 to 5 liquidators bidding a uniform random give-back in [0, bonus].

| Metric | Result |
|---|---:|
| Auctions | 300 |
| Losing bids that existed | 767 |
| **Losing bids revealed** | **0** |
| Values revealed per auction | 2 (winning give-back, winner) |
| Rule violations (winner = max give-back, within [0, bonus]) | 0 |
| Borrower's share of the bonus: average | **76.42%** |
| median | 81.18% |
| min / max | 10.38% / 99.96% |
| Auctions where the borrower got 0 | 0 |

Why the average is ~76%: the winner is the maximum of k uniform bids, whose expectation is k/(k+1) of the bonus — 67% with 2 bidders, 83% with 5. The eval shows the two claims that matter: **losing bids are never revealed**, and **the borrower always receives the winning give-back**.

Rerun: `node scripts/eval-auction.mjs`
