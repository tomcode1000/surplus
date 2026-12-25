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

## Any number of liquidators

The same rule run with many more liquidators: 1,000 auctions at each size, bonus 100, each bid a uniform random give-back in [0, bonus]. 254 is the number of bots that competed in the Venus THE incident.

| Liquidators | Auctions | Losing bids | Losing bids revealed | Borrower's share of the bonus: average | worst auction | k/(k+1) |
|---:|---:|---:|---:|---:|---:|---:|
| 2 | 1,000 | 1,000 | 0 | 65.21% | 2.07% | 66.67% |
| 5 | 1,000 | 4,000 | 0 | 83.06% | 24.07% | 83.33% |
| 10 | 1,000 | 9,000 | 0 | 90.75% | 49.75% | 90.91% |
| 50 | 1,000 | 49,000 | 0 | 98.03% | 82.78% | 98.04% |
| 100 | 1,000 | 99,000 | 0 | 99.03% | 93.58% | 99.01% |
| **254** | 1,000 | 253,000 | **0** | **99.62%** | 96.52% | 99.61% |

Only 2 values are public per auction at every size (the winning give-back and the winner), and the rule was never violated. The contract keeps one running best bid, not a list, so a bid costs the same however many came before it: the [100-bidder test](../test/Surplus.ts) checks that the best of 100 sealed bids wins and that bid #100 uses no more gas than bid #2.

Rerun: `node scripts/eval-auction.mjs`
