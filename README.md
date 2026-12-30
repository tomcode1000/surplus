# Surplus

**Get liquidated. Keep the surplus.**

[![CI](https://github.com/tomcode1000/surplus/actions/workflows/main.yml/badge.svg)](https://github.com/tomcode1000/surplus/actions/workflows/main.yml) [![CodeQL](https://github.com/tomcode1000/surplus/actions/workflows/codeql.yml/badge.svg)](https://github.com/tomcode1000/surplus/actions/workflows/codeql.yml) [![Tests](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Ftomcode1000%2Fsurplus%2Fmaster%2Fdocs%2Fassets%2Ftest-summary.json&query=%24.passing&label=tests&suffix=%20passing&color=brightgreen)](docs/assets/test-summary.json) [![Live demo](https://img.shields.io/badge/live_demo-surplus.quorumhq.xyz-F0B90B)](https://surplus.quorumhq.xyz) [![Demo video](https://img.shields.io/badge/demo_video-2%3A24-FF0000?logo=youtube&logoColor=white)](https://youtu.be/NW8r4xxcgZE) [![BSC testnet](https://img.shields.io/badge/network-BSC_testnet_(97)-F0B90B)](https://testnet.bscscan.com/address/0x199Fce7E1c7f8c39eE722498518178cEB0335512#code) [![Zama FHE](https://img.shields.io/badge/encryption-Zama_FHE-FFD208)](https://docs.zama.ai/protocol)

**Live app: https://surplus.quorumhq.xyz** · **Demo video (2:24): https://youtu.be/NW8r4xxcgZE**. Open the app and press "Run the demo" to watch a full liquidation on BSC testnet: real transactions, encrypted bids, no wallet needed.

Surplus is a lending market on BNB Chain where a liquidation is a **sealed-bid auction**. When your loan goes underwater, liquidators don't race each other for your collateral and the bonus on top. Each one sends an **encrypted bid**: how much of the bonus they will give back to you. The contract compares the bids with Zama's FHE while they stay encrypted, reveals only the winner's address, and **the give-back lands in your wallet in Zama's confidential cUSDC**, as an amount only you and the winner can read. No bid amount is ever made public, the winning one included.

**What that looks like:** on 27 December, Alice borrowed 2,000 mUSD against 10 of Venus's testnet TSLAB tokens. The price fell from $400 to $240 and her loan became liquidatable. Two liquidators sent sealed bids: Bob offered to give back 40 and Carol 70, and nobody could read either bid. At close the contract revealed only Carol's address. At settlement Carol's locked deposit repaid $1,000 of Alice's debt, and **Alice was paid 70 cUSDC** from Carol's escrow ([settle transaction](https://testnet.bscscan.com/tx/0x682c3bac163cadf119fc67325b2038250c1381e3abf33b38a11fd515ed2995ea)). On chain that payment is an encrypted handle: Alice decrypts it to 70 with her own key, while Bob and a public decryption are refused. On Venus today Alice would have got nothing back: the $100 bonus is split between the fastest bot and the protocol.

**Track:** Zama, Confidential Onchain Finance (BNB Chain Privacy Hackathon) · **Network:** BNB Smart Chain testnet (chain 97) · **Collateral and price:** Venus's testnet TSLAB token and Venus's own oracle · **Full run record:** [docs/runs/2026-12-27-run-venus.json](docs/runs/2026-12-27-run-venus.json)

## What it has done so far

| | |
|---|---|
| Live liquidations settled end to end on BSC testnet | Auction 1 on the current contracts: 2 sealed bids, only the winner's address revealed, **70 cUSDC of a $100 bonus back to the borrower**, amount encrypted on chain |
| Bid amounts made public | **0**. Bob's bid has no decryption path; the winning amount was paid as encrypted cUSDC and a public decryption of it is refused |
| Deposits left stuck after settlement | **0**. Bob took back his 1,000 mUSD and his cUSDC escrow, Carol took back the escrow she did not pay out, and the auction contract holds 0 mUSD |
| Contract tests (local FHEVM mock) | **37 passing**, including 100 liquidators on one auction, who can and cannot decrypt the give-back, and the tests that no auction can get stuck |
| Offline eval of the auction rule | 6,300 auctions, **0 losing bids revealed**; with 254 bidders the borrower keeps on average **99.62%** of the bonus ([docs/eval-auction.md](docs/eval-auction.md)) |

![Surplus home page: auction 1 settled, the borrower keeps 70 cUSDC, 70% of the bonus](docs/landing.png)

## 6 clicks for judges

0. [The live app](https://surplus.quorumhq.xyz): open it and press "Run the demo". The keeper on our server runs a whole liquidation on BSC testnet while you watch, about 12 minutes from deposit to the borrower's decrypted give-back. [The first run started from the public site](docs/runs/2026-12-27-run-live-site.json): 14 transactions, auction 2, 70 cUSDC back to the borrower. [A second run on 28 December](docs/runs/2026-12-28-run-live-site.json), auction 3, ended the same way, in under 13 minutes:

   ![A run started from the public site: the keeper funds a borrower, opens auction 3, two bots send sealed bids, then close, settle, and the borrower decrypts 70 cUSDC](docs/live-run.png)


1. [Bob's bid on BscScan](https://testnet.bscscan.com/tx/0xbf54c9711cb831e8fe621ac8dce249b8489e8544a928369144970cfccf4606d7): the input is an encrypted handle and an FHEVM input proof. The amount (40) appears nowhere on chain; `node scripts/check-bid.mjs` searches the transaction for it.
2. [The close transaction](https://testnet.bscscan.com/tx/0xf79b50b1d79e3164f993a1979ee51bf00d5b59cd5f9ab711ae5638ba710b67ae): exactly one value becomes publicly decryptable, the winner's address. The best bid stays encrypted.
3. [The settle transaction](https://testnet.bscscan.com/tx/0x682c3bac163cadf119fc67325b2038250c1381e3abf33b38a11fd515ed2995ea): the KMS signature on the winner is checked on chain (`FHE.checkSignatures`), Carol's deposit repays the debt, and Alice is paid in cUSDC with a `confidentialTransfer` whose amount is a ciphertext.
4. [The run record](docs/runs/2026-12-27-run-venus.json): all 29 transactions of the run, the actors, both bids, and the decryption results (Alice and Carol read 70; Bob and the public are refused).
5. [The auction's verified source on BscScan](https://testnet.bscscan.com/address/0x199Fce7E1c7f8c39eE722498518178cEB0335512#code) and [the pool's](https://testnet.bscscan.com/address/0x49525129c8ed85743c99cfcfdf8cc074ad659906#code): the code running on chain is the code in this repo, so the rules above can be read where they execute.

## Proof: a liquidation where the borrower got the bonus back

Every step is a BNB Smart Chain testnet transaction you can open:

| Step | When (UTC) | Proof |
|---|---|---|
| Alice deposits 10 TSLAB ($4,000 at Venus's oracle price) and borrows 2,000 mUSD. Health factor 1.4 | 27 Dec 15:12 | [deposit](https://testnet.bscscan.com/tx/0xbff994909d54c72a6ed64565ae057c7291f86271d1f87faa3c9f2c6565ea65e3) · [borrow](https://testnet.bscscan.com/tx/0x0b7e408902d03268203cd23161ab66fa1b50aebc9293631004cbe79a1c77c99d) |
| The price falls 40%, $400 to $240 (a labelled demo drill on top of Venus's oracle). Health factor 0.84, liquidatable | 27 Dec 15:13 | [drill](https://testnet.bscscan.com/tx/0xd5dd6593cbeaf46630e4478cefd48f59f9a5c1689c73453855cfad1cd99c012d) |
| Anyone opens the auction: repay 1,000 mUSD (50% close factor), bonus up to 100 (10%), 10 minutes to bid | 27 Dec 15:13 | [openAuction](https://testnet.bscscan.com/tx/0x70a5b290f2a32155b7adc179eeb6c809d38157010d24afa4573e31e2ed56ddaa) |
| Bob and Carol wrap test USDC into Zama's confidential cUSDC (ERC-7984) | 27 Dec 15:14 | [Bob](https://testnet.bscscan.com/tx/0xb493cfeac8e80b4d821fe28e1fcc32e598f8df9bbb6f7db85243bd58e344c928) · [Carol](https://testnet.bscscan.com/tx/0x227f70ccf193da240f03d7f28114868b9b022b115cfe07f0d2bc7e7b01a9e6e6) |
| Each locks 1,000 mUSD, escrows the whole bonus in cUSDC, and sends a sealed bid encrypted on their side | 27 Dec 15:15 | [Bob](https://testnet.bscscan.com/tx/0xbf54c9711cb831e8fe621ac8dce249b8489e8544a928369144970cfccf4606d7) · [Carol](https://testnet.bscscan.com/tx/0xe0be85f439f034bdb0dab09d0bafc1d16de0d4aa938547b4823e650734b327d9) |
| After the window, anyone closes the auction. Only the winner's address becomes decryptable | 27 Dec 15:23 | [close](https://testnet.bscscan.com/tx/0xf79b50b1d79e3164f993a1979ee51bf00d5b59cd5f9ab711ae5638ba710b67ae) |
| Settle with Zama's KMS proof: Carol wins. Her deposit repays 1,000 mUSD, she receives the collateral, and **her escrow pays Alice the winning give-back in cUSDC**, amount encrypted | 27 Dec 15:23 | [settle](https://testnet.bscscan.com/tx/0x682c3bac163cadf119fc67325b2038250c1381e3abf33b38a11fd515ed2995ea) |
| Bob lost, so he takes back his deposit and escrow; Carol takes back the 30 cUSDC she did not pay. The auction contract holds 0 mUSD | 27 Dec 15:23 | [Bob](https://testnet.bscscan.com/tx/0xc2e45879b199fa36c06755afc931c6b0726ccae95d620f0aed81457b015900c2) · [Carol](https://testnet.bscscan.com/tx/0xd14b4c8187a4c26c0a7ff85006ad4e96589148e92572be60ccf76e263d8d8ee0) |
| Alice decrypts the give-back with her own key: **70 cUSDC**. Bob asking for the same handle is refused, and so is a public decryption | 27 Dec | [run record](docs/runs/2026-12-27-run-venus.json) |

![Who can read the give-back: Alice and Carol read 70 cUSDC; Bob and a public decryption are refused](docs/who-can-decrypt.png)

This is what the app shows for that auction. Both bids show as "encrypted"; only Alice and Carol can read the 70:

![Auction 1, today vs Surplus: 0 cUSDC back on Venus, 70 cUSDC back on Surplus](docs/compare.png)

![The live auction: Carol won, both bids encrypted, only Alice and Carol can read the give-back](docs/bids.png)

![Auction 1 in the app: settled, the winning give-back is an encrypted handle, Alice decrypted 70 cUSDC](docs/auction-result.png)

## Who it is for

**Borrowers** on BNB Chain lending markets, at the moment their loan is liquidated. Today on Venus a liquidation is first come, first served. Venus's own docs say liquidations are "not auctioned and have no bidding process". The liquidator repays part of the debt and takes collateral worth the repayment **plus a 10% bonus**, and the borrower gets none of that bonus back.

How much money is that? In the **4 to 5 December 2026 crash**, Venus liquidators repaid **$13.6M of debt across 3,095 liquidations**, $9.1M of it in two hours (Venus's [crash review](https://community.venus.io/t/venus-december-2026-post-quantum-crash-review/6085)). At a ~10% incentive that is roughly **$1.36M of borrowers' collateral paid out as liquidation bonuses**, about half to the protocol and half to liquidators. Sources and the arithmetic are in [RESEARCH.md](RESEARCH.md).

**Liquidators** use it because they win on price instead of speed. In the Venus THE incident, BlockSec counted [254 addresses competing across 8,048 liquidation transactions](https://blocksec.com/blog/venus-the-incident-lessons-from-three-lines-of-defense). In a gas race, every bot but one pays and earns nothing. In Surplus a bot gives back what it can afford and keeps a fair margin.

![Why both sides use it: the borrower gets $70 instead of $0; the liquidator keeps $30 instead of racing 254 bots](docs/why.png)

## Why the bids must be encrypted

If bids were public, every liquidator would wait, see the best bid and beat it by a cent at the last second. The borrower would get almost nothing back, and it would be the same speed race as today. Sealed bids make each liquidator bid the most it can really afford. Without FHE you would need a trusted auctioneer holding the bids off chain. Here the contract does that job, and nobody, the contract included, ever reads a losing bid. Paying the give-back in confidential cUSDC goes one step further: the winning price stays private too, so no bot can learn what the others pay and undercut them next time.

| Encrypted | Public |
|---|---|
| every bid amount | that an auction exists for a liquidatable loan |
| the current best bid | the loan's collateral and debt (the pool is public by design) |
| the winner's address, until close | the winner's address, after the KMS reveal |
| losing bids, forever | that the borrower was paid (a cUSDC transfer, amount hidden) |
| the winning bid and the give-back, readable only by the borrower and the winner | |

![What stays private and what is public on purpose](docs/privacy.png)

You can check the first row yourself. Bob offered 40, and `node scripts/check-bid.mjs` reads his bid back from BSC testnet and searches it for that number:

![Bob's bid read from BSC testnet: an FHE handle and a 230-byte proof; the amount 40 is not in it](docs/bid-onchain.png)

The app lists the same handles for every bid on an auction. The losing one is never decrypted:

![Sealed bids on auction 1: Bob lost, never decrypted; Carol won, paid encrypted](docs/sealed-bids.png)

## How it works

1. **Borrow.** Deposit TSLAB, borrow mUSD. The limits are Venus's own for TSLAB (VIP-633): 60% loan-to-value, liquidated past 70%, 10% bonus, 50% close factor.
2. **The price drops and anyone opens an auction** for the loan (`openAuction`). The repay amount and the largest possible give-back are public.
3. **Liquidators bid for 10 minutes.** A bid is "how much of the bonus I give back", encrypted on the bidder's machine with Zama's SDK. With its first bid each bidder locks the repay amount in mUSD and escrows the whole bonus in Zama's confidential cUSDC. Both are the same for every bidder, so they reveal nothing.
4. **Close.** After the window anyone calls `close`, and only the winner's address becomes publicly decryptable.
5. **Settle.** Anyone submits Zama's KMS proof for the winner. The contract checks it, the winner's deposit repays the debt, the winner gets the collateral, and the winner's escrow pays the borrower the winning bid in cUSDC, still encrypted. The borrower reads it with their own key.
6. **Everyone takes back what is still locked** with `withdrawDeposit`: losers their deposit and escrow, the winner the escrow it did not pay out.

What the auction contract does with each bid, in order:

```
submitBid(id, encryptedBid, inputProof)
  first bid from this address  -> lock the repay amount in mUSD
                                  escrow the whole bonus in cUSDC (confidentialTransferFrom)
  bid  = FHE.fromExternal(encryptedBid, inputProof)      the bidder's encrypted give-back (euint64)
  bid  = FHE.min(bid, escrowed)                          nobody can promise more than it escrowed
  better = FHE.gt(bid, bestBid)                          compared without decrypting
  bestBid    = FHE.select(better, bid, bestBid)          one running best, not a list
  bestBidder = FHE.select(better, FHE.asEaddress(msg.sender), bestBidder)
close(id)        -> FHE.makePubliclyDecryptable(bestBidder)    the winner's address, nothing else
settle(id, ...)  -> FHE.checkSignatures(...), repay the debt, hand over the collateral,
                    cUSDC.confidentialTransfer(borrower, bestBid)   amount stays encrypted;
                    FHE.allow(giveBack, borrower) and (giveBack, winner) only
```

The contract keeps one running best bid, not a list of bids. So the 100th bid costs the same as the 2nd, and the auction takes any number of liquidators.

![Auction 1 in the app: auction contract 0x199F…5512, debt to repay, max give-back, 2 sealed bids](docs/auction.png)

## How Zama's FHE is used

| Need | FHE call | Where |
|---|---|---|
| Take an encrypted bid from a liquidator | `externalEuint64` + `FHE.fromExternal` with an input proof | `submitBid` |
| Escrow the bonus without revealing a balance | Zama's confidential cUSDC (ERC-7984) `confidentialTransferFrom`, which returns the encrypted amount that really moved | `submitBid` |
| Cap a bid at what the bidder escrowed | `FHE.min` | `submitBid` |
| Compare a new bid with the best so far, without decrypting | `FHE.gt` | `submitBid` |
| Keep the best bid and the winner's address encrypted | `FHE.select` on `euint64` and `eaddress` | `submitBid` |
| Reveal only the winner's address | `FHE.makePubliclyDecryptable` on one handle | `close` |
| Prove the reveal is genuine | `FHE.checkSignatures` against Zama's KMS | `settle` |
| Pay the borrower without revealing the amount | `FHE.sub`, `FHE.select`, `confidentialTransfer`, `FHE.allow` to the borrower and winner only | `settle` |
| Encrypt a bid on the bidder's machine | `@fhevm/sdk` `encryptValues` (browser and bots) | `web/app.js`, `scripts/keeper.mjs` |
| Get the KMS proof of the winner | `decryptPublicValuesWithSignatures` | `scripts/finish-venus.mjs`, `scripts/keeper.mjs` |
| Let the borrower read the give-back | `@fhevm/sdk` user decryption with a signed permit | the app's Decrypt button, `scripts/run-venus.mjs` |

Contracts inherit `ZamaMultiChainConfig` (`@fhevm/solidity` 0.14.9), which sets Zama's BSC testnet coprocessor, ACL `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36` and KMS verifier `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`.

## How BNB Chain is used

- **BNB Smart Chain testnet** (chain 97) for every contract and every transaction above.
- **Venus's testnet TSLAB token** as collateral (`0x10d63B1203E5A0719AbbE927C8BFc87135b2F129`, not ours; anyone can take some from its `faucet`).
- **Venus's testnet oracle** (`0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823`) for the price, read through `VenusPriceSource`. Venus's testnet price is fixed at $400, so `VenusPriceSource` has an owner-only drill multiplier to simulate a crash. It is labelled as a demo aid in the contract.
- **Venus's risk parameters for TSLAB** (VIP-633), so the loan behaves like the same loan on Venus.
- **mUSD**, the debt token, is a testnet mock.
- **Zama's confidential cUSDC on BSC testnet** (`0xbD875FBC6048461f703691793049Da082CeF9e78`, not ours) for the bidders' escrow and the borrower's give-back. Anyone can mint its test USDC and wrap it.

## An auction always finishes

A sealed-bid auction only works if the winner really pays and a loan can never get stuck in it.

| What could go wrong | What Surplus does |
|---|---|
| A bot bids the whole bonus from an empty wallet, wins, and never pays | Every bidder locks the repay amount with its first bid, and the winner's deposit pays the debt. |
| A bot promises a give-back it does not have | Its bid counts only up to the cUSDC that really arrived in escrow. A wallet with no cUSDC escrows 0 and its bid counts as 0, so it cannot beat an honest bid. |
| Losing bidders' money | Each loser takes its deposit and escrow back with `withdrawDeposit` once the auction is settled. |
| The price keeps falling during the 10 minutes | Settlement still goes through: the winner gets the collateral that exists, and any shortfall comes off the give-back before the borrower is paid. |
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
npm test                          # 37 contract tests on the local FHEVM mock
npm run test:summary              # the same tests; writes docs/assets/test-summary.json (the README badge)
node scripts/eval-auction.mjs     # the 6,300-auction eval, writes docs/eval-auction.json
node scripts/check-bid.mjs        # reads Bob's bid from BSC testnet and shows the amount 40 is not in it
```

## Run it yourself

Requirements: Node 22. Put `BSC_TESTNET_RPC_URL` and `BSC_TESTNET_PRIVATE_KEY` (a funded testnet key) in `.env`; it is never committed.

```bash
npm run compile -- --build-profile production
node scripts/deploy-venus.mjs     # deploys LendingPool (which deploys LiquidationAuction); writes docs/runs/<date>-deploy-venus.json
node scripts/run-venus.mjs        # supply, borrow, drill, auction, two encrypted bids, close, settle, Alice decrypts
node scripts/finish-venus.mjs     # only if a run stopped early: close, KMS reveal, settle, refunds
```

The app is static files in `web/`:

```bash
python -m http.server 8766 --directory web   # then open http://127.0.0.1:8766
node scripts/keeper.mjs                      # optional: powers the "Run the demo" button (port 8787, or KEEPER_PORT in .env)
```

To host it on an Ubuntu server that runs Caddy: `bash deploy/make-bundle.sh` builds `dist/surplus-deploy.tgz` (no keys inside); on the server, `bash server-setup.sh <domain>` serves the site, runs the keeper as a service behind `/keeper`, and caps public demo runs per day (`KEEPER_MAX_RUNS_PER_DAY`). Later updates: `bash /opt/surplus/deploy/update.sh`.

To verify the source on BscScan, put an Etherscan API key in `.env` as `BSCSCAN_API_KEY` and run `npx hardhat --build-profile production verify etherscan --network bscTestnet <address> <constructor args>` (the pool and auction were deployed from the production build).

### Contracts

| Contract | What it does | Testnet address |
|---|---|---|
| `LendingPool.sol` | supply, borrow, repay, interest, health factor, `openAuction`, settlement | [`0x49525129c8ed85743c99cfcfdf8cc074ad659906`](https://testnet.bscscan.com/address/0x49525129c8ed85743c99cfcfdf8cc074ad659906) · [verified source](https://testnet.bscscan.com/address/0x49525129c8ed85743c99cfcfdf8cc074ad659906#code) |
| `LiquidationAuction.sol` | sealed bids, deposits, cUSDC escrow, close, KMS-checked settle, confidential payout, no-bid fallback | [`0x199Fce7E1c7f8c39eE722498518178cEB0335512`](https://testnet.bscscan.com/address/0x199Fce7E1c7f8c39eE722498518178cEB0335512) · [verified source](https://testnet.bscscan.com/address/0x199Fce7E1c7f8c39eE722498518178cEB0335512#code) |
| `VenusPriceSource.sol` | reads Venus's oracle, owner-only demo drill | [`0x9745C991B6A09Bc625551350B0e082391d15d5F8`](https://testnet.bscscan.com/address/0x9745C991B6A09Bc625551350B0e082391d15d5F8) |
| `mocks/MockToken.sol` | mUSD, the testnet debt token | [`0x10e52AE1548EC0603391f1154747dEC036c8C1F1`](https://testnet.bscscan.com/address/0x10e52AE1548EC0603391f1154747dEC036c8C1F1) |
| Zama's cUSDC (not ours) | confidential ERC-7984 stablecoin for escrow and give-back | [`0xbD875FBC6048461f703691793049Da082CeF9e78`](https://testnet.bscscan.com/address/0xbD875FBC6048461f703691793049Da082CeF9e78) |

Deploy record: [docs/runs/2026-12-27-deploy-venus.json](docs/runs/2026-12-27-deploy-venus.json). Earlier runs, where the give-back was paid in public TSLAB, are kept in [docs/runs/2026-12-26-run-venus.json](docs/runs/2026-12-26-run-venus.json) and [docs/runs/2026-12-24-run-venus.json](docs/runs/2026-12-24-run-venus.json).

## Limits

- **Liquidation still costs the borrower something.** Surplus does not cancel the liquidation or the debt. It returns the part of the bonus that competition squeezes out of liquidators.
- **Health factors are public by design.** Surplus does not hide who is liquidatable. It changes who gets the bonus.
- **Testnet pieces.** The pool and mUSD are ours; the collateral and the price are Venus's testnet token and oracle. The drill is a demo aid because Venus's testnet price does not move on its own.
- **Mainnet path.** The contracts run unchanged on Zama's BNB Chain mainnet, which Zama targets for 2027. Surplus can run as its own market on the same assets, or a lending market can adopt the auction as its liquidation path.
- **One sealed round per liquidation**, with a 10-minute window. A longer window gives more bidders time; a shorter one limits price risk.
- **Bidders lock the repay amount and escrow the bonus** for the length of the auction, and take back what they did not pay after settlement. A borrower can add collateral during their auction but cannot withdraw any.
- **Off-chain collusion** between liquidators is not prevented. Sealed bids make it harder to enforce, and the no-bid fallback means it can never pay a cartel more than today's full bonus.
- **Trust in Zama's KMS** for the reveal is a protocol assumption.

Plan and threat model: [PLAN.md](PLAN.md). Sources: [RESEARCH.md](RESEARCH.md).

## License

MIT (see `LICENSE`).
