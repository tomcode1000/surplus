# Surplus

**Get liquidated. Keep the surplus.**

Surplus is a small lending market on BNB Chain where liquidations are **sealed-bid auctions**. When a loan goes underwater, liquidators do not race each other — they submit **encrypted bids** of how much of their liquidation bonus they will give back to the borrower. The contract finds the best bid on ciphertext with Zama's FHE, reveals only the winner, and the borrower keeps the difference.

- Track: **Zama — Confidential Onchain Finance** (BNB Chain Privacy Hackathon, HackQuest)
- Network: **BNB Smart Chain testnet (chain 97)**
- Built on: **Zama Protocol FHE** (`@fhevm/solidity 0.14.9`), Hardhat 3, viem

## For judges — start here

_To be filled once the testnet run is recorded in [`docs/runs/`](docs/runs/)._

| Claim | Check it here | What you should see |
|---|---|---|
| The loan, the price drop and the auction | _tx link_ | health factor below 1, auction opened |
| Bids are encrypted | _tx links_ | encrypted inputs on-chain, no plaintext bids |
| Only the winner is revealed | _tx link_ | `close` makes two handles publicly decryptable |
| The borrower gets the surplus back | _tx link_ | collateral rebate transferred to the borrower |
| Tests | `npm test` | 13 passing |

## The idea

Today on a lending market (Venus, Lista), when your loan is liquidated the liquidator repays your debt and takes your collateral **plus a bonus** (about 10%). The bonus goes to whichever bot is fastest. In the Dec 4–5, 2026 crash, Venus liquidators repaid **$13.6M across 3,095 liquidations** in about two hours — roughly **$1.36M of borrower collateral went to bonuses**.

Surplus replaces "first caller wins" with a blind auction:

- **Bids are encrypted** (`externalEuint128` → `FHE.fromExternal`). No one — not the borrower, not the other liquidators, not the contract — sees a bid.
- The contract keeps the **best bid** and the **winner's address** on ciphertext (`FHE.gt`, `FHE.select`, including `eaddress` select).
- At close, **only the winner's bid and address** are made publicly decryptable (`FHE.makePubliclyDecryptable`) and verified on-chain against Zama's KMS signatures (`FHE.checkSignatures`).
- Settlement pays the winner the collateral minus the returned bonus, and **pays the borrower the returned bonus**.
- **Losing bids stay encrypted forever.** There is no path to decrypt them.

**Example.** Debt $100, collateral $110, bonus $10.
Today: the fastest bot repays $100, takes $110, keeps $10. Borrower gets $0.
Surplus: bids are "bonus I give back" — A $2, B $6, C $4. **B wins**, takes $4, borrower gets **$6**.

### What stays private

| Encrypted | Public |
|---|---|
| every bid amount | that an auction exists for a liquidatable loan |
| the current best bid | the loan's collateral and debt |
| the winner's address, until close | the winning bid and the winner after the KMS reveal |
| losing bids, forever | the borrower's rebate |

See [`PLAN.md`](PLAN.md) for the full plan and threat model, and [`RESEARCH.md`](RESEARCH.md) for the sources and numbers.

## Contracts

| Contract | What it does |
|---|---|
| `contracts/LendingPool.sol` | supply, borrow, repay, simple interest, health factor, `openAuction` |
| `contracts/LiquidationAuction.sol` | sealed bids, best bid + winner on ciphertext, reveal, settle, borrower rebate |
| `contracts/VenusPriceSource.sol` | reads **Venus's own oracle** for the collateral price (`getPrice(TSLAB)` = $400), with an owner-only **demo drill** multiplier to simulate a crash (testnet price is fixed) |
| `contracts/IPriceSource.sol` | the price-source interface |
| `contracts/mocks/MockToken.sol` | mock ERC-20 with a faucet — the debt token mUSD is a **testnet mock** |
| `contracts/mocks/MockOracle.sol`, `MockVenusOracle.sol` | local-test price sources |

**Collateral:** Venus's testnet **TSLAB** token (`0x10d63B1203E5A0719AbbE927C8BFc87135b2F129`, not ours — anyone can take some from its `faucet(uint256)`).
**Price:** Venus's testnet oracle (`0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823`).
**Debt:** mock mUSD (testnet mock).

Risk parameters: 75% max LTV, 80% liquidation threshold, 10% liquidation incentive, 0% protocol share, 50% close factor, 5% APR simple interest.

## Run it

```bash
npm ci
npm run compile
npm test            # 13 tests on the local FHEVM mock
```

Deploy to BNB Smart Chain testnet (needs `BSC_TESTNET_RPC_URL` and `BSC_TESTNET_PRIVATE_KEY` in the environment or Hardhat keystore):

```bash
npm run deploy:bscTestnet
```

## Limits (honest)

- The pool, tokens and oracle are **testnet mocks**; a real lending market would plug the auction into its own liquidation path.
- Health factors are public by design. Surplus does not hide who is liquidatable — it changes who gets the bonus.
- The auction is a single sealed-bid round per liquidation, not a full order book.
- A borrower cannot withdraw collateral while their auction is active.

## License

MIT (see `LICENSE`).
