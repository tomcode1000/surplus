# Surplus

**Get liquidated. Keep the surplus.**

Surplus is a small lending market on BNB Chain where liquidations are **sealed-bid auctions**. When a loan goes underwater, liquidators do not race each other — they submit **encrypted bids** of how much of their liquidation bonus they will give back to the borrower. The contract finds the best bid on ciphertext with Zama's FHE, reveals only the winner, and the borrower keeps the difference.

- Track: **Zama — Confidential Onchain Finance** (BNB Chain Privacy Hackathon, HackQuest)
- Network: **BNB Smart Chain testnet (chain 97)**
- Collateral: **Venus's testnet TSLAB token**, priced by **Venus's own oracle**
- Built on: **Zama Protocol FHE** (`@fhevm/solidity 0.14.9`), Hardhat 3, viem

## For judges — start here

_The live Venus-TSLAB run is recorded in [`docs/runs/`](docs/runs/); this table is filled with its links once it lands on testnet._

| Claim | Check it here | What you should see |
|---|---|---|
| Alice's loan, the price drop and the auction | _tx link_ | health factor below 1, `openAuction` opens auction 1 |
| Bids are encrypted | _tx links_ | two `submitBid` txs with encrypted inputs; no plaintext bid on-chain |
| Only the winner is revealed | _tx link_ | `close` makes exactly two handles publicly decryptable |
| The borrower gets the surplus back | _tx link_ | TSLAB rebate transferred to Alice |
| The losing bid stays secret | `getAuction(1)` | only the best bid and winner handles exist; nothing else is stored |
| Tests | `npm test` | 14 passing |

## The idea

Today on a lending market like Venus, a liquidation is **first-come-first-served** — Venus's own docs say liquidations are "not auctioned and have no bidding process": any liquidator can call `liquidateBorrow()`, and the first transaction that lands wins. Bots race on speed, gas and private bundles.

When a borrower is liquidated, the liquidator repays part of the debt and seizes collateral **plus a bonus**. On Venus: close factor 50%, liquidation incentive 10% — repaying $1,000 seizes $1,100 of collateral, of which $50 goes to the protocol and the liquidator nets about $1,050. The borrower loses the whole 10% bonus, and the fastest bot gets it.

In the **Dec 4–5, 2026 crash**, Venus liquidators repaid **$13.6M of debt across 3,095 liquidations** in about two hours (BNB Chain Core Pool: $13.4M, 5.5% of its $245M borrows; $9.1M of it between 22:00 and 00:00). At a ~10% incentive, roughly **$1.36M of borrower collateral went to liquidation bonuses** — about half to the protocol, about half to liquidators and bots. ([sources and numbers](RESEARCH.md))

Surplus replaces "first caller wins" with a blind auction:

- **Bids are encrypted** (`externalEuint128` → `FHE.fromExternal`). No one — not the borrower, not the other liquidators, not the contract — sees a bid.
- The contract keeps the **best bid** and the **winner's address** on ciphertext (`FHE.gt`, `FHE.select`, including `eaddress` select).
- At close, **only the winner's bid and address** are made publicly decryptable (`FHE.makePubliclyDecryptable`) and verified on-chain against Zama's KMS signatures (`FHE.checkSignatures`).
- Settlement pays the winner the collateral minus the returned bonus, and **pays the borrower the returned bonus**.
- **Losing bids stay encrypted forever.** There is no path to decrypt them.

**Example.** Debt $100, collateral $110, bonus $10.
Today: the fastest bot repays $100, takes $110, keeps $10. Borrower gets $0.
Surplus: bids are "bonus I give back" — A $2, B $6, C $4. **B wins**, takes $4, borrower gets **$6**.

### Why a borrower would use it

When you borrow on a public lending market, the moment your health factor drops below 1, you are going to be liquidated — the only question is who gets the bonus. Today the fastest bot takes all of it: repay $1,000 of a $2,000 debt, and the liquidator seizes $1,100 of collateral, keeping about $50–100 of your money on top of the debt.

In Surplus the same loan goes to a blind auction, and **the bonus is bid back to you**. On a $2,000 debt (50% close factor = $1,000 repaid, 10% bonus = $100): two liquidators bid $40 and $70 to give back — the $70 bid wins, and **$70 of your collateral comes back to you** instead of going to a bot.

You get the same collateral asset (Venus's TSLAB), the same oracle price and the same limits Venus sets for TSLAB (60% LTV, liquidated past 70%, 10% bonus). What changes is only the moment of liquidation: the surplus is yours.

### Why a liquidator would use it

Today a liquidator wins by being the fastest: the bots watch the mempool for the oracle update and back-run it, pay priority fees and use private bundles. In the Venus THE incident, **254 liquidation bots competed across 8,048 transactions**.

In Surplus a liquidator wins by **offering the best give-back** — and only as long as it still profits. If the bonus is $100 and a bot gives back $70, it keeps $30 it would have earned by winning a gas race for the full $100. Bids are sealed, so no bot can copy your bid and outbid it by a cent, and there is no gas war to lose. Fast incumbents may prefer today's race; every other liquidator — and every borrower — is better off in the auction.

### What stays private

| Encrypted | Public |
|---|---|
| every bid amount | that an auction exists for a liquidatable loan |
| the current best bid | the loan's collateral and debt (the pool is public by design) |
| the winner's address, until close | the winning bid and the winner after the KMS reveal |
| losing bids, forever | the borrower's surplus |

See [`PLAN.md`](PLAN.md) for the plan and threat model and [`RESEARCH.md`](RESEARCH.md) for the sources.

## How it runs on BNB Chain

- **Collateral** is Venus's testnet **TSLAB** token (`0x10d63B1203E5A0719AbbE927C8BFc87135b2F129`, 18 decimals). It is not ours; anyone can take some from its `faucet(uint256)`.
- **Price** comes from Venus's testnet oracle (`0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823`), read through `VenusPriceSource`: `getPrice(TSLAB)` = **$400**.
- **Demo drill.** Venus's testnet price is fixed by governance, so `VenusPriceSource` has an owner-only `drillBps` multiplier (100% = no drill) to simulate a crash and trigger a liquidation. It is a testnet demo aid and is labelled as such in the contract.
- **Debt** is a mock mUSD (testnet mock).
- **Mainnet path.** Surplus is a liquidation module any lending market can adopt (swap "first caller wins" for "best sealed bid wins"), or a market of its own on the same assets. The contracts work unchanged on Zama's BNB Chain mainnet when it goes live (Zama mainnet on BNB Chain is slated for 2027).

## Contracts

| Contract | What it does |
|---|---|
| `contracts/LendingPool.sol` | supply, borrow, repay, simple interest, health factor, `openAuction` |
| `contracts/LiquidationAuction.sol` | sealed bids, best bid + winner on ciphertext, reveal, settle, borrower surplus |
| `contracts/VenusPriceSource.sol` | reads Venus's oracle `getPrice(TSLAB)`, owner-only demo drill |
| `contracts/IPriceSource.sol` | the price-source interface |
| `contracts/mocks/MockToken.sol` | mock ERC-20 with a faucet — the debt token mUSD is a **testnet mock** |
| `contracts/mocks/MockOracle.sol`, `MockVenusOracle.sol` | local-test price sources |

Risk parameters (Venus's own TSLAB figures, VIP-633): 60% max LTV, 70% liquidation threshold, 10% liquidation incentive, 0% protocol share (the whole bonus is auctioned), 50% close factor, 5% APR simple interest.

### Testnet addresses

_Filled by `scripts/deploy-venus.mjs` — see [`docs/runs/`](docs/runs/)._

## Run it

```bash
npm ci
npm run compile
npm test            # 14 tests on the local FHEVM mock
```

Deploy to BNB Smart Chain testnet (needs `BSC_TESTNET_RPC_URL` and `BSC_TESTNET_PRIVATE_KEY` in the environment or Hardhat keystore):

```bash
npm run deploy:bscTestnet     # Ignition, Venus TSLAB deployment
node scripts/run-venus.mjs    # the full live run: faucet, borrow, drill, auction, bids, close, settle
```

## Limits (honest)

- The pool and the mUSD debt token are **testnet mocks**; the collateral and the price are Venus's own testnet token and oracle. A real lending market would plug the auction into its own liquidation path.
- Health factors are public by design. Surplus does not hide who is liquidatable — it changes who gets the bonus.
- The drill multiplier is a demo aid: Venus's testnet price does not move on its own.
- The auction is a single sealed-bid round per liquidation, not a full order book.
- A borrower cannot withdraw collateral while their auction is active.

## License

MIT (see `LICENSE`).
