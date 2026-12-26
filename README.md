# Surplus

**Get liquidated. Keep the surplus.**

Surplus is a small lending market on BNB Chain where liquidations are **sealed-bid auctions**. When a loan goes underwater, liquidators do not race each other: they submit **encrypted bids** of how much of their liquidation bonus they will give back to the borrower. The contract finds the best bid on ciphertext with Zama's FHE, reveals only the winner, and the borrower keeps the difference.

- Track: **Zama — Confidential Onchain Finance** (BNB Chain Privacy Hackathon, HackQuest)
- Network: **BNB Smart Chain testnet (chain 97)**
- Collateral: **Venus's testnet TSLAB token**, priced by **Venus's own oracle**
- Built on: **Zama Protocol FHE** (`@fhevm/solidity 0.14.9`), Hardhat 3, viem

## For judges: start here

The live run is on **BNB Smart Chain testnet** against Venus's testnet TSLAB and Venus's oracle. Every link is a real transaction ([full record](docs/runs/2026-12-26-run-venus.json); an earlier run on the first deployment is in [docs/runs/2026-12-24-run-venus.json](docs/runs/2026-12-24-run-venus.json)).

| Claim | Check it here | What you should see |
|---|---|---|
| Alice's loan and the price drop | [borrow 2,000 mUSD](https://testnet.bscscan.com/tx/0x0035ee0cf7f8a6a14e8081bb1360baabd3c7f9cd5c28f4730b3f1c8710ea6615) → [drill $400 → $240](https://testnet.bscscan.com/tx/0xe8b65fad42c231c25b2d7ab9af4ef9e9b57c1d4c136456ee9eb86e341862afac) → [openAuction](https://testnet.bscscan.com/tx/0x36ef6206a7bf86315029c7a67d3ac246142279c0c586f3fc1adce2cfc8f36566) | health factor 1.4 → 0.84; auction 1: repay 1,000 mUSD, max give-back 100 mUSD |
| Bids are encrypted | [bob's bid](https://testnet.bscscan.com/tx/0xca0db950fd681ae83e4278969cff3d83a69a26e52b3db762ce10272ede0026e2) · [carol's bid](https://testnet.bscscan.com/tx/0x1a1f9ce94a6b25e3c48147ab75d4a4278770f05719947bb92ef1b601c7e8d5d0) | two `submitBid` txs with encrypted inputs (FHEVM input proof) and each bidder's 1,000 mUSD deposit; no plaintext bid anywhere on-chain |
| Only the winner is revealed | [close](https://testnet.bscscan.com/tx/0x080b45c623baa2da4e8e83da2c4a7b166d27c0afb0aa089ac6392aec2f2bbca1) | `close` makes exactly two handles publicly decryptable (best bid and winner); ACL `isAllowedForDecryption` = true for those two only |
| The losing bid stays secret | `getAuction(1)` on the [auction contract](https://testnet.bscscan.com/address/0x787cdc2260F31F90Ed050ff158c117Ed78703393) | the contract stores only the best bid and winner handles. The losing bid is not stored anywhere |
| The borrower gets the surplus | [settle](https://testnet.bscscan.com/tx/0x0d1644daf2a92d0471a5cce5f96620f17af2838a947dd52ed2e0c4fe8d968573) | carol's bid (70 mUSD back) won; her locked deposit repaid 1,000 mUSD of Alice's debt; **Alice received 0.2917 TSLAB = $70** at $240; bob's 40 mUSD bid was never revealed |
| The loser gets its deposit back | [withdrawDeposit](https://testnet.bscscan.com/tx/0x15c85c1fe21131c0970cc744abd6f4d8919d4f798902358f74d8c928bd5034bd) | bob's 1,000 mUSD deposit returned; the auction contract holds 0 mUSD afterwards |
| Tests | `npm test` | 33 passing, including [100 liquidators bidding on one auction](test/Surplus.ts) |
| An auction always finishes | [8 tests](test/Surplus.ts) | an empty wallet cannot bid; a winner cannot refuse to pay; a price crash, a borrower who tops up, or no bids at all never leave a loan or a deposit stuck |
| The auction rule over 300 simulated auctions | [docs/eval-auction.md](docs/eval-auction.md) | 767 losing bids, **0 revealed**; the borrower kept on average **76.42%** of the bonus |
| The same rule with 10, 100 and 254 liquidators | [docs/eval-auction.md](docs/eval-auction.md#any-number-of-liquidators) | 6,000 auctions, 0 losing bids revealed; with 254 bidders the borrower kept on average **99.62%** of the bonus |

**Live deployment:** pool [`0xcfa5…5565`](https://testnet.bscscan.com/address/0xcfa5b1c196410f15f8482be2acf2a54ddc955565) · auction [`0x787c…3393`](https://testnet.bscscan.com/address/0x787cdc2260F31F90Ed050ff158c117Ed78703393) · price source [`0x9745…d5F8`](https://testnet.bscscan.com/address/0x9745C991B6A09Bc625551350B0e082391d15d5F8) · collateral [Venus TSLAB](https://testnet.bscscan.com/address/0x10d63B1203E5A0719AbbE927C8BFc87135b2F129) · Venus oracle [`0x3cD6…7823`](https://testnet.bscscan.com/address/0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823)

## The idea

Today on a lending market like Venus, a liquidation is **first-come-first-served**: Venus's own docs say liquidations are "not auctioned and have no bidding process": any liquidator can call `liquidateBorrow()`, and the first transaction that lands wins. Bots race on speed, gas and private bundles.

When a borrower is liquidated, the liquidator repays part of the debt and seizes collateral **plus a bonus**. On Venus: close factor 50%, liquidation incentive 10%. Repaying $1,000 seizes $1,100 of collateral, of which $50 goes to the protocol and the liquidator nets about $1,050. The borrower loses the whole 10% bonus, and the fastest bot gets it.

In the **Dec 4 to 5, 2026 crash**, Venus liquidators repaid **$13.6M of debt across 3,095 liquidations** in about two hours (BNB Chain Core Pool: $13.4M, 5.5% of its $245M borrows; $9.1M of it between 22:00 and 00:00). At a ~10% incentive, roughly **$1.36M of borrower collateral went to liquidation bonuses**: about half to the protocol, about half to liquidators and bots. ([sources and numbers](RESEARCH.md))

Surplus replaces "first caller wins" with a blind auction:

- **Bids are encrypted** (`externalEuint128` → `FHE.fromExternal`). No one sees a bid: not the borrower, not the other liquidators, not the contract.
- The contract keeps the **best bid** and the **winner's address** on ciphertext (`FHE.gt`, `FHE.select`, including `eaddress` select).
- At close, **only the winner's bid and address** are made publicly decryptable (`FHE.makePubliclyDecryptable`) and verified on-chain against Zama's KMS signatures (`FHE.checkSignatures`).
- Settlement pays the winner the collateral minus the returned bonus, and **pays the borrower the returned bonus**.
- **Losing bids stay encrypted forever.** There is no path to decrypt them.

**Example.** Debt $100, collateral $110, bonus $10.
Today: the fastest bot repays $100, takes $110, keeps $10. Borrower gets $0.
Surplus: bids are "bonus I give back": A $2, B $6, C $4. **B wins**, takes $4, borrower gets **$6**.

### Any number of liquidators

The auction takes any number of bidders, from 2 to the 254 bots of the Venus THE incident or more.

1. The loan becomes liquidatable and an auction opens for 10 minutes (`BID_WINDOW`).
2. Each liquidator sends **one transaction with one encrypted bid**.
3. The contract never stores a list of bids. It keeps a **running best**: each new bid is compared with the current best on ciphertext (`FHE.gt`), and the bid and the bidder's encrypted address replace the best only if higher (`FHE.select`). So the 100th bid costs the same as the 2nd, and 1,000 bidders work the same way as 2.
4. A bid above the bonus is capped at the bonus (`FHE.min`).
5. At the deadline, only the best bid and the winner are revealed. Every losing bid stays encrypted.

| Situation | What happens |
|---|---|
| Two bots bid the same amount | The earlier bid wins (strict `>`). |
| A bot spams bids | Each spam bid costs it gas. The best bid can only go up, so spam can never lower what the borrower gets. |
| A bot bids twice | Allowed. Its second bid can only raise the best. |
| More bots join | The best give-back can only go up. Bots cannot see each other's bids, so the only way to win is to give back more. |

### An auction always finishes

A sealed-bid auction only works if the winner really pays and a loan never gets stuck in it.

| What could go wrong | What Surplus does |
|---|---|
| A bot bids the whole bonus from an empty wallet, wins, and never pays | Every bidder **locks the repay amount** with its first bid. It is the same public amount for everyone, so it reveals nothing about the bid. A wallet that cannot pay cannot bid, and the winner's deposit pays the debt at settlement. |
| Losing bidders' money | Each loser takes its deposit back with `withdrawDeposit` once the auction is settled. |
| The price keeps falling during the 10 minutes | Settlement still goes through: the winner is paid first from the collateral that exists, and the borrower gets whatever is left. |
| The borrower tops up or repays during the auction | The borrower can add collateral while the auction runs. If the loan is healthy again at settlement, nothing is liquidated and every deposit comes back. |
| Nobody bids | After the window, anyone can call `fallbackLiquidate` and liquidate at the full bonus, first come first served, exactly as on Venus today. |

Each row has a test in [test/Surplus.ts](test/Surplus.ts).

Proof: the [100-bidder test](test/Surplus.ts) (the best of 100 sealed bids wins, bid #100 uses no more gas than bid #2) and the [scale eval](docs/eval-auction.md#any-number-of-liquidators) (99.62% of the bonus back to the borrower on average with 254 bidders).

### Why a borrower would use it

When you borrow on a public lending market, the moment your health factor drops below 1, you are going to be liquidated. The only question is who gets the bonus. Today the fastest bot takes all of it: repay $1,000 of a $2,000 debt, and the liquidator seizes $1,100 of collateral, keeping about $50 to $100 of your money on top of the debt.

In Surplus the same loan goes to a blind auction, and **the bonus is bid back to you**. On a $2,000 debt (50% close factor = $1,000 repaid, 10% bonus = $100): every liquidator sends a sealed bid of how much to give back. If the best of them is $70, the $70 bid wins and **$70 of your collateral comes back to you** instead of going to a bot. The more liquidators bid, the closer the give-back gets to the full $100.

You get the same collateral asset (Venus's TSLAB), the same oracle price and the same limits Venus sets for TSLAB (60% LTV, liquidated past 70%, 10% bonus). What changes is only the moment of liquidation: the surplus is yours.

### Why a liquidator would use it

Today a liquidator wins by being the fastest: the bots watch the mempool for the oracle update and back-run it, pay priority fees and use private bundles. In the Venus THE incident, **254 liquidation bots competed across 8,048 transactions**.

In Surplus a liquidator wins by **offering the best give-back**, and only as long as it still profits. If the bonus is $100 and a bot gives back $70, it keeps $30 it would have earned by winning a gas race for the full $100. Bids are sealed, so no bot can copy your bid and outbid it by a cent, and there is no gas war to lose. Fast incumbents may prefer today's race; every other liquidator, and every borrower, is better off in the auction.

**Why liquidators keep coming when competition shrinks the margin.** Each bot picks its own bid, so it never gives back more than leaves it a profit after gas and price risk. If margins get thin and bots leave, fewer bids come in, the winning give-back drops and the winner keeps more, which brings bots back. Profit settles at about the cost of doing the job, as in any competitive market. A lone bidder can bid 0 and keep the whole bonus, which is exactly what it earns on Venus today, and if nobody bids at all, the no-bid fallback pays the full bonus. Today 254 bots race and all but one earn nothing on each liquidation; the competition already exists, and Surplus sends it to the borrower instead of to gas fees.

In short: liquidators earn a fair margin instead of all or nothing in a gas race, borrowers get the rest, and if nobody bids it works exactly like Venus.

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
| `contracts/LiquidationAuction.sol` | sealed bids, best bid + winner on ciphertext, bidder deposits, reveal, settle, borrower surplus, no-bid fallback |
| `contracts/VenusPriceSource.sol` | reads Venus's oracle `getPrice(TSLAB)`, owner-only demo drill |
| `contracts/IPriceSource.sol` | the price-source interface |
| `contracts/mocks/MockToken.sol` | mock ERC-20 with a faucet. The debt token mUSD is a **testnet mock** |
| `contracts/mocks/MockOracle.sol`, `MockVenusOracle.sol` | local-test price sources |

Risk parameters (Venus's own TSLAB figures, VIP-633): 60% max LTV, 70% liquidation threshold, 10% liquidation incentive, 0% protocol share (the whole bonus is auctioned), 50% close factor, 5% APR simple interest.

### Testnet addresses

| Contract | Address |
|---|---|
| LendingPool | [`0xcfa5b1c196410f15f8482be2acf2a54ddc955565`](https://testnet.bscscan.com/address/0xcfa5b1c196410f15f8482be2acf2a54ddc955565) |
| LiquidationAuction | [`0x787cdc2260F31F90Ed050ff158c117Ed78703393`](https://testnet.bscscan.com/address/0x787cdc2260F31F90Ed050ff158c117Ed78703393) |
| VenusPriceSource | [`0x9745C991B6A09Bc625551350B0e082391d15d5F8`](https://testnet.bscscan.com/address/0x9745C991B6A09Bc625551350B0e082391d15d5F8) |
| mUSD (mock debt token) | [`0x10e52AE1548EC0603391f1154747dEC036c8C1F1`](https://testnet.bscscan.com/address/0x10e52AE1548EC0603391f1154747dEC036c8C1F1) |

Deployed by `scripts/deploy-venus.mjs` ([record](docs/runs/2026-12-25-deploy-venus.json)).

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
- Health factors are public by design. Surplus does not hide who is liquidatable. It changes who gets the bonus.
- The drill multiplier is a demo aid: Venus's testnet price does not move on its own.
- The auction is a single sealed-bid round per liquidation, not a full order book.
- A borrower can add collateral during their auction but cannot withdraw any.
- Bidders lock the repay amount for the length of the auction; losers take it back after settlement.

## License

MIT (see `LICENSE`).
