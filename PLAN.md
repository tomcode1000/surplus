# Surplus — "Get liquidated. Keep the surplus."

**BNB Chain Privacy Hackathon (HackQuest) — track: Zama, "Confidential Onchain Finance"**
Deadline: **2027-01-15 23:59 UTC**. Build started 2026-12-23.
Folder: `coding projects/surplus` · Status (2026-12-27): **give-back now paid in Zama's confidential cUSDC (ERC-7984)**: only the winner's address is revealed, the winning amount stays encrypted and only the borrower and winner can decrypt it. 37/37 local FHEVM mock tests pass; redeployed (pool `0x4952…9906`, auction `0x199F…5512`) and settled end to end on BSC testnet ([docs/runs/2026-12-27-run-venus.json](docs/runs/2026-12-27-run-venus.json)): Alice decrypted 70 cUSDC, Bob and public decryption refused. Next: public hosting of site + keeper, video, X post.

---

## 0. How we got here (the idea trail, kept so nothing is lost)

| Idea | Track | Why it was dropped |
|---|---|---|
| Cleanroom (private business account) | Privacy Pools | Mainnet only, ~$10 floor; user has no real funds |
| Vouch (prove balance ≥ X) | Zama | Textbook FHE threshold demo — common |
| Off-Book (confidential tokenized stocks) | Zama | Untaken keyword and easy, but the pain is a privacy *want*, not a money *loss*; FHE use is Zama's own wrapper |
| Divvy (private Flap dividends) | Flap | Good flip, but Flap beta integration unconfirmed and $5k prize |
| Hidden short interest | Zama | Best story, but a full lending market and repeats confidential-lending prior art |
| Quietdrop (private airdrop claim) | Zama | Self-serve and simple, but soft pain |
| **Surplus (this)** | **Zama** | **Real money lost at the bottleneck; FHE is the mechanism; lane empty** |

**Decisions locked in**
- **Free to build and demo:** BSC testnet only (chain 97), mock tokens, no real funds.
- **Self-serve:** we build our own small lending market so a borrower uses Surplus directly — no protocol has to integrate.
- **FHE is load-bearing:** sealed bids only work because bids stay encrypted.
- **One job:** a lending market where liquidations are sealed-bid auctions and the borrower keeps the bonus.
- **Fallback:** if the sealed-bid auction is not working end-to-end on testnet by **Dec 31**, switch to Off-Book.

---

## 1. The brief, word for word

### Hackathon tagline (HackQuest)
> "Build privacy-first payments, DeFi, wallets and agents on BNB Chain in a month-long online hackathon."

### Hackathon description
> Applications giving users "more control over what they reveal when they pay, trade, launch tokens or use onchain agents."

### Our track — Zama, "Confidential Onchain Finance"
> "Build a confidential onchain finance app on BNB Smart Chain testnet using Zama Protocol and fully homomorphic encryption, making confidentiality essential to the use case."

Judging criteria (word for word):
> "Use case: Does confidentiality enable something previously impossible? Would public data break the application?"
> "Confidentiality design: What remains encrypted, and who can decrypt it?"
> "Functionality: Does it work end-to-end on BSC testnet?"
> "UX: Does it make encrypted state feel simple?"
> "Mainnet readiness: Is the code clean, tested and documented?"
> (Live page re-read 2026-12-29 adds: a clear path to production. Theme check passed.)

Prize: $10,000 in cUSDT across up to five winners — 3,500 / 2,500 / 2,000 / 1,000 / 1,000.
Submission: working app on BSC testnet; contract + frontend code; live website; docs; 3-minute video; X thread/article; the four HackQuest links (codebase, app website, X post, video pitch).

---

## 2. The idea, in Jenny's formula

**`dated moment → measured pain → one-sentence flip → sponsor-only mechanism → keep-the-upside`**

- **Dated moment:** the Dec 4–5, 2026 crash. Crypto fell ~20% after the Dec 2 NSA post-quantum warning; BTC hit $40.8k; $4.4B liquidated across exchanges.
- **Measured pain (Venus, from Venus's own risk report):** on Dec 4–5, **liquidators repaid $13.6M of debt across 3,095 liquidations** — $13.4M on the BNB Chain Core Pool (5.5% of its $245M borrows); **$9.1M of it in two hours** (22:00–00:00). Dec 3–5: **$18.6M of collateral seized**. At Venus's ~10% liquidation incentive, roughly **$1.36M of borrower collateral went to bonuses over the two days** (about $0.91M in the two peak hours) — about half to the protocol, half to liquidators/bots. (Checked 2026-12-29: $13.6M × 10%; see RESEARCH.md.)
- **One-sentence flip:** **"Liquidators bid blind. The borrower keeps the bonus."** / **"Get liquidated. Keep the surplus."**
- **Sponsor-only mechanism (FHE):** liquidators submit **sealed bids** of how much of their bonus they will give back. The contract compares bids **on ciphertext** (`FHE.gt` + `FHE.select`), keeps the best bid and the winner's address encrypted (`eaddress` select), and at close makes **only the winner** publicly decryptable through Zama's KMS. Losing bids are never revealed to anyone.
- **Keep-the-upside:** the borrower is still liquidated (debt repaid), but keeps most of the liquidator's bonus instead of losing it to a bot.

### The relatable story (Ada)
> Ada deposits $110 of BNB and borrows $100. The price drops. She gets liquidated.
> Today: a bot repays her $100, takes her $110, keeps the $10 bonus. Ada gets nothing back.
> With Surplus: liquidators bid blind on how much of the bonus they'll return. The best bid wins. **Ada gets $6 back.**

### Example numbers
- Debt $100, collateral $110, health < 1.
- Today: fastest bot repays $100, takes $110, keeps $10. Borrower gets $0.
- Surplus: bids are "bonus I will give back": A returns $2, B returns $6, C returns $4 → **B wins**, takes $4, borrower gets **$6**.

### What it solves / what it does not
- Solves: the borrower's liquidation bonus is auctioned back to them; liquidators compete on price, not gas.
- Does not solve: the borrower is still liquidated; the debt is still repaid; the health check is still public.
- For: borrowers on BNB Chain lending markets; lending protocols that want better borrower outcomes; liquidators who'd rather compete on price than gas.

### Why FHE is load-bearing
- If bids are public, liquidators see each other and outbid by one cent — the borrower gets almost nothing back. Secrecy is the reason the borrower gets paid.
- Without FHE there is no trustless version: you'd need a trusted auctioneer holding sealed bids off-chain.
- Not load-bearing: the mock tokens, mock oracle and the lending pool are testnet plumbing standing in for Venus/Lista — label them as mocks.

### Why this is not drift
- Theme: privacy-first **DeFi** on BNB Chain. Track: **Confidential Onchain Finance**, Zama Protocol on BSC testnet.
- One protocol (Zama FHE), one chain (BNB Chain), one job (liquidation auction in our own market).
- The first screen of the README says the one thing no other entry does: **the bonus goes back to the borrower**.

---

## 3. What we are building

### Contracts (`contracts/`)
1. **`MockToken.sol`** — plain ERC-20 with `mint` (faucet). Two instances: collateral (mBNB) and debt (mUSD). Clearly labelled mock.
2. **`MockOracle.sol`** — stores the collateral price; owner can set it for the demo (price drop = liquidation trigger).
3. **`LendingPool.sol`** — the small lending market:
   - suppliers deposit mUSD and receive shares; borrowers deposit mBNB collateral and borrow mUSD;
   - simple interest accrual; LTV / liquidation threshold;
   - `healthFactor(user)`; when health < 1 anyone can call `openAuction(user)` which opens a `LiquidationAuction` for that loan;
   - the auction settles back into the pool: debt repaid, collateral seized, rebate paid to the borrower.
4. **`LiquidationAuction.sol`** — the hero:
   - `submitBid(auctionId, externalEuint64 encryptedGiveBack, bytes inputProof)` — sealed bid = how much of the liquidator's bonus is returned to the borrower;
   - best bid and best bidder tracked with `FHE.gt` + `FHE.select` (including `eaddress` select);
   - `close(auctionId)` → `FHE.makePubliclyDecryptable(winnerHandle)` → KMS;
   - `settle(auctionId, decryptionProof)` → `FHE.checkSignatures`, then: winner repays the debt, receives the collateral minus the rebate, borrower receives the rebate;
   - losing bids stay encrypted forever; bid after close rejected; double settle rejected.
5. **Tests** (`test/`): pool math, interest, health factor, liquidation trigger, bid ordering, ties, minimum bid, late bid, double settle, losing bids never decrypted, rebate amount, access control — all on the local FHEVM mock.

### App (`app/` or `frontend/`)
- **Borrower view (Ada):** deposit collateral, borrow, health bar, "auction open" state, receipt comparing old way ($0) vs Surplus (+$6).
- **Liquidator view:** submit a sealed bid (encrypts the number in the browser with Zama SDK), see your bid as a ciphertext handle, raise it while open.
- **Verify page:** auction tx, the encrypted losing bids still on-chain, the winner reveal, the settlement tx, the rebate tx.

### Docs and evidence
- `README.md` — opens with a **For judges** table: claim → one-click evidence; badges (CI, tests, live demo, video, Zama, BNB Chain).
- `docs/runs/` — dated JSON of real BSC testnet runs: deploy txs, auction open, encrypted bids, reveal, settle, rebate (scrub keys).
- `docs/` — threat model, privacy design (what is encrypted, who can decrypt), limitations, tests summary.
- `docs/assets/test-summary.json` — generated for the README badge.
- CI (GitHub Actions) + CodeQL.
- **Video (≤3 min)** + **X post**.

---

## 4. Threat model (honest, for the write-up)
- **Encrypted:** every bid amount, the current best bid, the winner's address until close.
- **Public:** that an auction exists for a liquidatable loan, the loan's collateral/debt in the mock pool, auction close time, the winning bid and winner after KMS reveal, the borrower's rebate.
- **Who can decrypt:** only the winner's bid is made publicly decryptable at close; losing bids stay encrypted forever (no ACL grant).
- **Risks:** spam/zero bids (mitigate: minimum bid increment + bid deposit); off-chain collusion (not solved); the mock pool is not a real lending market; health is public by design.

---

## 5. Build plan (2026-12-23 → 2027-01-15)

| Dates | Deliverable | Done when |
|---|---|---|
| **Dec 23–24** | `MockToken`, `MockOracle`, `LendingPool` + tests | supply/borrow/repay/health tests pass on local FHEVM mock |
| **Dec 25–27** | `LiquidationAuction` + tests | sealed bid → best bid → reveal → settle → rebate passes locally; losing bids stay encrypted |
| **Dec 28–29** | Deploy to BSC testnet; first live auction | real txs saved in `docs/runs/` |
| **Dec 30** | **Gate:** auction works end-to-end on testnet? | if no → switch to Off-Book |
| **Dec 30–Jan 3** | Frontend (borrower, liquidator, verify) | live on the hosted site |
| **Jan 4–6** | Hardening: more tests, edge cases, CI + CodeQL, README For judges table, test summary | CI green, badges render |
| **Jan 7–9** | Video (≤3 min) + X post | uploaded and linked in README |
| **Jan 10–12** | Buffer: re-run the full flow on testnet, fix, refresh evidence | all evidence links work |
| **Jan 13–14** | Submit on HackQuest (codebase, app, X post, video) | submitted before **Jan 15 23:59 UTC** |

---

## 6. Verified facts (2026-12-23)
- BSC testnet chain 97 reachable; Zama contracts deployed: ACL `0x9Adac873Ae2f737AF011f0778305Cff0B220ac36`, FHEVMExecutor `0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08`, KMSVerifier `0x1F7CAD0c05fDED5F988683AdfDB4F242b310cdcB`, cUSDCMock `0xbD875FBC6048461f703691793049Da082CeF9e78`, USDCMock `0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc`; relayer `https://relayer.testnet.zama.org`.
- `@fhevm/solidity@0.14.9`: `FHE.gt(euint64,euint64)`, `FHE.select(ebool, euint64 / euint32 / eaddress)`, `FHE.makePubliclyDecryptable(euint64/euint32)`, `FHE.checkSignatures` all exist.
- `@openzeppelin/confidential-contracts@0.5.3` ships `ERC7984ERC20Wrapper`, `ERC7984Freezable`, `ERC7984Restricted` (not needed for Surplus's core; useful if we add confidential balances later).
- Local template: `npm ci`, `npm run compile` (solc 0.8.27), `npm test` 3/3 passing.
