# Surplus

**Get liquidated. Keep the surplus.**

Surplus is a lending market on BNB Chain where a liquidation is a **sealed-bid auction**. When your loan goes underwater, liquidators don't race each other for your collateral and the bonus on top. Each one sends an **encrypted bid**: how much of the bonus they will give back to you. The contract compares the bids with Zama's FHE while they stay encrypted, reveals only the winner, and **the give-back lands in your wallet**. Losing bids are never revealed to anyone.

**What that looks like:** on 25 December, Alice borrowed 2,000 mUSD against 10 of Venus's testnet TSLAB tokens. The price fell from $400 to $240 and her loan became liquidatable. Two liquidators sent sealed bids. Bob offered to give back $40 and Carol $70, and nobody could read either bid. At close the contract revealed only Carol's $70. At settlement Carol's locked deposit repaid $1,000 of Alice's debt, and **Alice received $70 of her collateral back** (0.2917 TSLAB, [settle transaction](https://testnet.bscscan.com/tx/0x0d1644daf2a92d0471a5cce5f96620f17af2838a947dd52ed2e0c4fe8d968573)). On Venus today Alice would have got nothing back: the $100 bonus is split between the fastest bot and the protocol.

**Track:** Zama, Confidential Onchain Finance (BNB Chain Privacy Hackathon) · **Network:** BNB Smart Chain testnet (chain 97) · **Collateral and price:** Venus's testnet TSLAB token and Venus's own oracle · **Full run record:** [docs/runs/2026-12-26-run-venus.json](docs/runs/2026-12-26-run-venus.json)

## What it has done so far

| | |
|---|---|
| Live liquidations settled end to end on BSC testnet | Auction 1 on the current contracts: 2 sealed bids, only the winner revealed, **$70 of a $100 bonus back to the borrower** |
| Losing bids revealed | **0**. Bob's bid was never stored and has no decryption path |
| Deposits left stuck after settlement | **0**. Bob took his 1,000 mUSD back and the auction contract holds 0 mUSD |
| Contract tests (local FHEVM mock) | **33 passing**, including 100 liquidators on one auction and 8 tests that no auction can get stuck |
| Offline eval of the auction rule | 6,300 auctions, **0 losing bids revealed**; with 254 bidders the borrower keeps on average **99.62%** of the bonus ([docs/eval-auction.md](docs/eval-auction.md)) |

![Surplus home page: auction 1 settled, the borrower kept 70 mUSD, 70% of the bonus](docs/landing.png)

## 4 clicks for judges

1. [Bob's bid on BscScan](https://testnet.bscscan.com/tx/0xca0db950fd681ae83e4278969cff3d83a69a26e52b3db762ce10272ede0026e2): the input is an encrypted handle and an FHEVM input proof. The amount (40 mUSD) appears nowhere on chain.
2. [The close transaction](https://testnet.bscscan.com/tx/0x080b45c623baa2da4e8e83da2c4a7b166d27c0afb0aa089ac6392aec2f2bbca1): exactly two values become publicly decryptable, the best bid and the winner. Zama's ACL returns `isAllowedForDecryption = true` for those two handles.
3. [The settle transaction](https://testnet.bscscan.com/tx/0x0d1644daf2a92d0471a5cce5f96620f17af2838a947dd52ed2e0c4fe8d968573): the KMS signatures are checked on chain (`FHE.checkSignatures`), Carol's deposit repays the debt, and Alice receives 0.2917 TSLAB, which is $70 at $240.
4. [The run record](docs/runs/2026-12-26-run-venus.json): all 29 transactions of the run, the actors, both bids and the result.

## Proof: a liquidation where the borrower got the bonus back

Every step is a BNB Smart Chain testnet transaction you can open:

| Step | When (UTC) | Proof |
|---|---|---|
| Alice deposits 10 TSLAB ($4,000 at Venus's oracle price) and borrows 2,000 mUSD. Health factor 1.4 | 25 Dec 15:03 | [deposit](https://testnet.bscscan.com/tx/0xf86ac4366f94ceab0752e8e2a21a799b419f3e6369eeeff61f96ae7965235e3c) · [borrow](https://testnet.bscscan.com/tx/0x0035ee0cf7f8a6a14e8081bb1360baabd3c7f9cd5c28f4730b3f1c8710ea6615) |
| The price falls 40%, $400 to $240 (a labelled demo drill on top of Venus's oracle). Health factor 0.84, liquidatable | 25 Dec 15:03 | [drill](https://testnet.bscscan.com/tx/0xe8b65fad42c231c25b2d7ab9af4ef9e9b57c1d4c136456ee9eb86e341862afac) |
| Anyone opens the auction: repay 1,000 mUSD (50% close factor), bonus up to 100 mUSD (10%), 10 minutes to bid | 25 Dec 15:04 | [openAuction](https://testnet.bscscan.com/tx/0x36ef6206a7bf86315029c7a67d3ac246142279c0c586f3fc1adce2cfc8f36566) |
| Bob and Carol each lock 1,000 mUSD and send a sealed bid. The amounts are encrypted on their side before they are sent | 25 Dec 15:12 | [Bob](https://testnet.bscscan.com/tx/0xca0db950fd681ae83e4278969cff3d83a69a26e52b3db762ce10272ede0026e2) · [Carol](https://testnet.bscscan.com/tx/0x1a1f9ce94a6b25e3c48147ab75d4a4278770f05719947bb92ef1b601c7e8d5d0) |
| After the window, anyone closes the auction. Only the best bid and the winner's address become decryptable | 26 Dec 17:39 | [close](https://testnet.bscscan.com/tx/0x080b45c623baa2da4e8e83da2c4a7b166d27c0afb0aa089ac6392aec2f2bbca1) |
| Settle with Zama's KMS proofs: Carol (70 mUSD) wins. Her deposit repays 1,000 mUSD, she receives $1,100 of collateral minus Alice's $70, and **Alice receives 0.2917 TSLAB ($70)** | 26 Dec 17:40 | [settle](https://testnet.bscscan.com/tx/0x0d1644daf2a92d0471a5cce5f96620f17af2838a947dd52ed2e0c4fe8d968573) |
| Bob lost, so he takes his 1,000 mUSD deposit back. The auction contract now holds 0 mUSD | 26 Dec 17:40 | [withdrawDeposit](https://testnet.bscscan.com/tx/0x15c85c1fe21131c0970cc744abd6f4d8919d4f798902358f74d8c928bd5034bd) |

This is what the app shows for that auction. Carol's bid is public because she won; Bob's is shown only as "encrypted":

![The live auction: Carol won with 70 mUSD, Bob's bid is encrypted and was never revealed](docs/bids.png)

![Auction 1 in the app: settled, the borrower keeps 70 mUSD, the losing bid was never revealed](docs/auction-result.png)

## Who it is for

**Borrowers** on BNB Chain lending markets, at the moment their loan is liquidated. Today on Venus a liquidation is first come, first served. Venus's own docs say liquidations are "not auctioned and have no bidding process". The liquidator repays part of the debt and takes collateral worth the repayment **plus a 10% bonus**, and the borrower gets none of that bonus back.

How much money is that? In the **4 to 5 December 2026 crash**, Venus liquidators repaid **$13.6M of debt across 3,095 liquidations**, $9.1M of it in two hours (Venus's [crash review](https://community.venus.io/t/venus-december-2026-post-quantum-crash-review/6085)). At a ~10% incentive that is roughly **$1.36M of borrowers' collateral paid out as liquidation bonuses**, about half to the protocol and half to liquidators. Sources and the arithmetic are in [RESEARCH.md](RESEARCH.md).

**Liquidators** use it because they win on price instead of speed. In the Venus THE incident, BlockSec counted [254 addresses competing across 8,048 liquidation transactions](https://blocksec.com/blog/venus-the-incident-lessons-from-three-lines-of-defense). In a gas race, every bot but one pays and earns nothing. In Surplus a bot gives back what it can afford and keeps a fair margin.

![Why both sides use it: the borrower gets $70 instead of $0; the liquidator keeps $30 instead of racing 254 bots](docs/why.png)

## Why the bids must be encrypted

If bids were public, every liquidator would wait, see the best bid and beat it by a cent at the last second. The borrower would get almost nothing back, and it would be the same speed race as today. Sealed bids make each liquidator bid the most it can really afford. Without FHE you would need a trusted auctioneer holding the bids off chain. Here the contract does that job, and nobody, the contract included, ever reads a losing bid.

| Encrypted | Public |
|---|---|
| every bid amount | that an auction exists for a liquidatable loan |
| the current best bid | the loan's collateral and debt (the pool is public by design) |
| the winner's address, until close | the winning bid and the winner, after the KMS reveal |
| losing bids, forever | the borrower's surplus |

![What stays private and what is public on purpose](docs/privacy.png)

## How it works

1. **Borrow.** Deposit TSLAB, borrow mUSD. The limits are Venus's own for TSLAB (VIP-633): 60% loan-to-value, liquidated past 70%, 10% bonus, 50% close factor.
2. **The price drops and anyone opens an auction** for the loan (`openAuction`). The repay amount and the largest possible give-back are public.
3. **Liquidators bid for 10 minutes.** A bid is "how much of the bonus I give back", encrypted on the bidder's machine with Zama's SDK. Each bidder locks the repay amount with its first bid.
4. **Close.** After the window anyone calls `close`, and only the best bid and the winner become publicly decryptable.
5. **Settle.** Anyone submits Zama's KMS decryption proofs. The contract checks them, the winner's deposit repays the debt, the winner gets the collateral minus the give-back, and the borrower gets the give-back.
6. **Losers take their deposit back** with `withdrawDeposit`.

What the auction contract does with each bid, in order:

```
submitBid(id, encryptedBid, inputProof)
  first bid from this address  -> lock the repay amount (same for every bidder, reveals nothing)
  bid  = FHE.fromExternal(encryptedBid, inputProof)      the bidder's encrypted give-back
  bid  = FHE.min(bid, maxGiveBack)                       nobody can promise more than the bonus
  better = FHE.gt(bid, bestBid)                          compared without decrypting
  bestBid    = FHE.select(better, bid, bestBid)          one running best, not a list
  bestBidder = FHE.select(better, FHE.asEaddress(msg.sender), bestBidder)
close(id)        -> FHE.makePubliclyDecryptable(bestBid, bestBidder)   nothing else
settle(id, ...)  -> FHE.checkSignatures(...) then pay out
```

The contract keeps one running best bid, not a list of bids. So the 100th bid costs the same as the 2nd, and the auction takes any number of liquidators.

![Auction 1 in the app: debt to repay, max give-back, 2 sealed bids](docs/auction.png)

## How Zama's FHE is used

| Need | FHE call | Where |
|---|---|---|
| Take an encrypted bid from a liquidator | `externalEuint128` + `FHE.fromExternal` with an input proof | `submitBid` |
| Cap a bid at the bonus that exists | `FHE.min` | `submitBid` |
| Compare a new bid with the best so far, without decrypting | `FHE.gt` | `submitBid` |
| Keep the best bid and the winner's address encrypted | `FHE.select` on `euint128` and `eaddress` | `submitBid` |
| Reveal only the winner | `FHE.makePubliclyDecryptable` on two handles | `close` |
| Prove the reveal is genuine | `FHE.checkSignatures` against Zama's KMS | `settle` |
| Encrypt a bid on the bidder's machine | `@fhevm/sdk` `encryptValues` (browser and bots) | `web/app.js`, `scripts/keeper.mjs` |
| Get the KMS proofs | `decryptPublicValuesWithSignatures` | `scripts/finish-venus.mjs`, `scripts/keeper.mjs` |

Contracts inherit `ZamaMultiChainConfig` (`@fhevm/solidity` 0.14.9), which sets Zama's BSC testnet coprocessor, ACL `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` and KMS verifier `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`.

## How BNB Chain is used

- **BNB Smart Chain testnet** (chain 97) for every contract and every transaction above.
- **Venus's testnet TSLAB token** as collateral (`0x10d63B1203E5A0719AbbE927C8BFc87135b2F129`, not ours; anyone can take some from its `faucet`).
- **Venus's testnet oracle** (`0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823`) for the price, read through `VenusPriceSource`. Venus's testnet price is fixed at $400, so `VenusPriceSource` has an owner-only drill multiplier to simulate a crash. It is labelled as a demo aid in the contract.
- **Venus's risk parameters for TSLAB** (VIP-633), so the loan behaves like the same loan on Venus.
- **mUSD**, the debt token, is a testnet mock.

## An auction always finishes

A sealed-bid auction only works if the winner really pays and a loan can never get stuck in it.

| What could go wrong | What Surplus does |
|---|---|
| A bot bids the whole bonus from an empty wallet, wins, and never pays | Every bidder locks the repay amount with its first bid. A wallet that cannot pay cannot bid, and the winner's deposit pays the debt. |
| Losing bidders' money | Each loser takes its deposit back with `withdrawDeposit` once the auction is settled. |
| The price keeps falling during the 10 minutes | Settlement still goes through: the winner is paid first from the collateral that exists, and the borrower gets whatever is left. |
| The borrower tops up or repays during the auction | The borrower can add collateral while the auction runs. If the loan is healthy again at settlement, nothing is liquidated and every deposit comes back. |
| Nobody bids | After the window anyone can call `fallbackLiquidate` and liquidate at the full bonus, first come first served, exactly as on Venus today. |

Each row has a test in [test/Surplus.ts](test/Surplus.ts).

## Any number of liquidators

The live run had two bidders. The contract takes any number: each bid is one transaction compared against one stored best.

- **Ties** go to the earlier bid.
- **Spam bids** cost the spammer gas and a locked deposit, and can never lower the best bid.
- **A bot may bid again**; its new bid can only raise the best.
- **More bots only push the give-back up**, because nobody can see the others' bids.

A [contract test](test/Surplus.ts) runs 100 liquidators on one auction: the best of 100 sealed bids wins, and bid #100 uses no more gas than bid #2. The [offline eval](docs/eval-auction.md) runs the same rule over 6,300 simulated auctions:

| Liquidators | Borrower's average share of the bonus | Losing bids revealed |
|---:|---:|---:|
| 2 | 65.21% | 0 |
| 10 | 90.75% | 0 |
| 100 | 99.03% | 0 |
| 254 | 99.62% | 0 |

The eval draws each bid at random between 0 and the bonus. It measures the rule (the best bid always wins, losing bids are never revealed), not how real bots will price their bids. Rerun it with `node scripts/eval-auction.mjs`.

**Why liquidators keep coming.** Each bot picks its own bid, so it never gives back more than leaves it a profit after gas and price risk. If margins get thin and bots leave, fewer bids come in, the winner keeps more, and bots come back. A lone bidder can bid 0 and keep the whole bonus, which is what it earns on Venus today. Liquidators earn a fair margin instead of all or nothing in a gas race, borrowers get the rest, and if nobody bids it works exactly like Venus.

## Check it yourself

**In the app:** the Verify page lists every transaction of the run, each linked to BscScan.

![Verify: every step of the run is a BNB Chain testnet transaction](docs/verify.png)

**From a clone of this repo** (Node 22, no keys, nothing is sent):

```bash
npm ci
npm test                          # 33 contract tests on the local FHEVM mock
node scripts/eval-auction.mjs     # the 6,300-auction eval, writes docs/eval-auction.json
```

## Run it yourself

Requirements: Node 22. Put `BSC_TESTNET_RPC_URL` and `BSC_TESTNET_PRIVATE_KEY` (a funded testnet key) in `.env`; it is never committed.

```bash
npm run compile -- --build-profile production
node scripts/deploy-venus.mjs     # deploys LendingPool (which deploys LiquidationAuction); writes docs/runs/<date>-deploy-venus.json
node scripts/run-venus.mjs        # supply, Alice borrows, price drill, open auction, two encrypted bids
node scripts/finish-venus.mjs     # after the 10-minute window: close, KMS reveal, settle, losers take deposits back
```

The app is static files in `web/`:

```bash
python -m http.server 8766 --directory web   # then open http://127.0.0.1:8766
node scripts/keeper.mjs                      # optional: powers the "Run the demo" button (port 8787)
```

### Contracts

| Contract | What it does | Testnet address |
|---|---|---|
| `LendingPool.sol` | supply, borrow, repay, interest, health factor, `openAuction`, settlement | [`0xcfa5b1c196410f15f8482be2acf2a54ddc955565`](https://testnet.bscscan.com/address/0xcfa5b1c196410f15f8482be2acf2a54ddc955565) |
| `LiquidationAuction.sol` | sealed bids, deposits, close, KMS-checked settle, no-bid fallback | [`0x787cdc2260F31F90Ed050ff158c117Ed78703393`](https://testnet.bscscan.com/address/0x787cdc2260F31F90Ed050ff158c117Ed78703393) |
| `VenusPriceSource.sol` | reads Venus's oracle, owner-only demo drill | [`0x9745C991B6A09Bc625551350B0e082391d15d5F8`](https://testnet.bscscan.com/address/0x9745C991B6A09Bc625551350B0e082391d15d5F8) |
| `mocks/MockToken.sol` | mUSD, the testnet debt token | [`0x10e52AE1548EC0603391f1154747dEC036c8C1F1`](https://testnet.bscscan.com/address/0x10e52AE1548EC0603391f1154747dEC036c8C1F1) |

Deploy record: [docs/runs/2026-12-25-deploy-venus.json](docs/runs/2026-12-25-deploy-venus.json). An earlier run on the first deployment is kept in [docs/runs/2026-12-24-run-venus.json](docs/runs/2026-12-24-run-venus.json).

## Limits

- **Liquidation still costs the borrower something.** Surplus does not cancel the liquidation or the debt. It returns the part of the bonus that competition squeezes out of liquidators.
- **Health factors are public by design.** Surplus does not hide who is liquidatable. It changes who gets the bonus.
- **Testnet pieces.** The pool and mUSD are ours; the collateral and the price are Venus's testnet token and oracle. The drill is a demo aid because Venus's testnet price does not move on its own.
- **Mainnet path.** The contracts run unchanged on Zama's BNB Chain mainnet, which Zama targets for 2027. Surplus can run as its own market on the same assets, or a lending market can adopt the auction as its liquidation path.
- **One sealed round per liquidation**, with a 10-minute window. A longer window gives more bidders time; a shorter one limits price risk.
- **Bidders lock the repay amount** for the length of the auction, and losers take it back after settlement. A borrower can add collateral during their auction but cannot withdraw any.
- **Off-chain collusion** between liquidators is not prevented. Sealed bids make it harder to enforce, and the no-bid fallback means it can never pay a cartel more than today's full bonus.
- **Trust in Zama's KMS** for the reveal is a protocol assumption.

Plan and threat model: [PLAN.md](PLAN.md). Sources: [RESEARCH.md](RESEARCH.md).

## License

MIT (see `LICENSE`).
