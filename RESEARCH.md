# Research — BNB Chain Privacy Hackathon: user bottlenecks, the numbers, and why Surplus

Collected 2026-12-23. Sources listed at the end of each section.

---

## A. The brief

- **Hackathon (HackQuest):** "Build privacy-first payments, DeFi, wallets and agents on BNB Chain in a month-long online hackathon." Dec 15, 2026 12:00 UTC → **Jan 15, 2027 23:59 UTC**.
- **Track — Zama, "Confidential Onchain Finance"** ($10,000 in cUSDT, up to 5 winners: 3,500 / 2,500 / 2,000 / 1,000 / 1,000): "Build a confidential onchain finance app on BNB Smart Chain testnet using Zama Protocol and fully homomorphic encryption, making confidentiality essential to the use case."
- **Judging:** use case ("Does confidentiality enable something previously impossible? Would public data break the application?"), confidentiality design ("What remains encrypted, and who can decrypt it?"), functionality (end-to-end on BSC testnet), UX ("Does it make encrypted state feel simple?"), mainnet readiness ("Is the code clean, tested and documented?").
- **Field:** 123 public repos match "BNB Privacy Hackathon" (GitHub search, 2026-12-23). Zama-track entries concentrate on payroll (×15), sealed-bid auctions (×8+), stop-loss/limit orders (×4), prediction markets (×2), escrow, agent spend caps, vesting, credit bureau, dark pool, merchant payments, governance (VeilVault private governor).

---

## B. BNB Chain DeFi context (size of the market)

- BSC DeFi TVL **$5.30B** on 2026-11-05 (4th among chains); stablecoins on BSC **$13.19B**. (Coinpaprika/DefiLlama)
- Lending TVL ~**$1.82B**, dominated by Venus (~$1B), Lista (~$616M), Aave V3 ($151M). (VanEck, June 2026)
- Venus Core Pool: **$1.17B** TVL (Nov 2026); by Dec 20, BNB Chain is **>99% of Venus deposits** and >97% of protocol revenue (Venus governance, Dec 21, 2026).
- PancakeSwap: $2.22B TVL, 74.1% of BSC DEX volume (Nov 2026).
- BNB Chain: ~3.6M daily active users, 33.8M monthly active users (VanEck, June 2026).

**Takeaway:** the two biggest DeFi venues on BNB Chain are lending (Venus, Lista) and DEX (PancakeSwap). Liquidations happen on the lending side, at scale.

---

## C. The liquidation bottleneck — measured

### Venus, November 2026 monthly report
- November 2026: **$6.4M** of collateral seized, **2,007 liquidation events** (+195% MoM); liquidations repaid $5.7M of debt.
- **Dec 3–5, 2026: $18.6M of collateral seized in three days** (~3× November), mostly BTCB ($11.4M) and BNB ($5.1M).

### Venus, December 2026 crash review (by Venus's risk manager)
- On **Dec 4–5, 2026** crypto fell ~20% after a Dec 2 warning from the NSA and eight tech companies about post-quantum cryptography. BTC fell to $40.8k; **over $4.4B of leveraged positions were liquidated across exchanges**.
- Venus: **liquidators repaid $13.6M of debt across 3,095 liquidations**. The BNB Chain Core Pool accounted for **$13.4M = 5.5% of its $245M of borrows** before the crash.
- **$9.1M of the $13.6M was repaid between 22:00 and 00:00** — the whole cascade happened in two hours.
- BTCB and BNB collateral backed 86% of debt repaid.

### How the bonus works (Venus docs)
- Close factor: typically **50%** of the debt can be repaid at once.
- Liquidation incentive: typically **10%** (110%). Part goes to the protocol (~5%), the rest to the liquidator (~5%).
- Formula: Collateral seized = repayment × incentive; protocol share = (collateral seized / incentive) × protocol share %.
- Example from the docs: repay $1,000 → liquidator receives $1,050, protocol gets $50.

### Rough arithmetic on the Dec 4–5 crash (to verify before quoting)
- $13.6M debt repaid × ~10% incentive ≈ **$1.36M of borrower collateral went to liquidation bonuses** over the 4–5 December crash (about $0.91M of it on the $9.1M repaid in the two peak hours).
- About half (~$0.68M) went to the protocol; about half (~$0.68M) went to liquidators/bots.
- In Surplus's design the sealed-bid auction is over the liquidator's share (~5%): bidders return part of it to the borrower. If bidders returned half, borrowers would recover roughly **$0.34M** in that one cascade.

### Academic research
- **Qin et al., "An Empirical Study of DeFi Liquidations: Incentives, Risks, and Instabilities" (ACM IMC 2021, arXiv 2106.06389):** existing liquidation designs "well incentivize liquidators but sell excessive amounts of discounted collateral at the borrowers' expenses." Liquidators made on average **$31.62K profit each**; the most active liquidator did **2,482 liquidations** for **$741.75K** profit.
- **"A Flash(bot) in the Pan: Measuring MEV in Private Pools" (arXiv 2206.04185):** fixed-spread liquidations are a prime MEV target; bots either front-run competing liquidators or back-run the oracle update that creates the opportunity.
- **Qin et al., "Mitigating DeFi Liquidations with Reversible Call Options" (arXiv 2303.15162):** borrowers face "an unnecessarily overwhelming liquidation risk"; liquidation is one of the major sources of MEV.

**Takeaway:** the liquidation bonus is the borrowers' money, the design is documented to favour liquidators over borrowers, and in the 4–5 December crash on BNB Chain's biggest lending protocol about **$1.36M** of borrower collateral was paid out as bonuses, about $0.91M of it in two hours.

---

## D. What users say (surveys and research articles)

- **1inch DeFi survey (Jan 2026, 8,163 global respondents):** top frustrations — gas fees 26.8%, security risks 22.4%, failed/slow transactions 17.7%, bridges 14%. 57.3% say security matters most in a DEX. (Industry-run survey — treat as directional.)
- **Ipsos for the DeFi Education Fund (fielded Sept 8–16, 2026, 1,545 US adults):** only **5% strongly trust DeFi** vs 42% for major banks; **74% value financial privacy**; **62% prefer to keep personal data private in transactions**.
- **Web3Privacy Now, "State of Decentralized Privacy 2026":** privacy "still has the fewest tools where people need them most"; 116 projects in its Explorer (45 wallets, 40 DeFi tools, 18 bridges, 11 messaging apps).
- **Inco, "Privacy Isn't a Tech Problem, It's a UX Problem":** mainstream users want privacy, but crypto privacy tools "look more like PGP than Signal".
- **WEPIN:** privacy tools are hard to use, carry a stigma, and users fear being flagged or having addresses blacklisted by exchanges.
- **Ghesmati et al. (2022), "User-perceived privacy in blockchain":** 50% of participants considered transaction privacy "very important".
- **Frontiers study (3,700+ respondents):** 25% view privacy as the single most important feature of blockchain technology.

**Takeaway:** privacy demand is real (74% value financial privacy), but the top user frustrations are gas, security and failed transactions — privacy products must be simple and solve a concrete loss, not a vague want.

---

## E. Other bottlenecks checked (and why they were not chosen)

- **Copy-trading / smart-money tracking:** GMGN, Nansen, Arkham, Cielo, Lookonchain track and copy wallets across BSC; front-running and crowding are named risks. But the fix (hidden orders / stop-loss / dark pool) is already taken by 4+ Zama entries.
- **Whale targeting:** CertiK Hack3D H1 2026 — Web3 losses > **$1.31B** across 344 incidents, wallet compromise **$444M** across 33 incidents; a whale lost **$25.6M** to a repeat phishing drain on Aug 12, 2026; wrench attacks rising (BBC; Jameson Lopp dashboard). Real, but FHE does not stop phishing or physical attacks; the fix is privacy of balances (Off-Book) — soft pain.
- **Airdrop claims:** no research found showing claims are the main exposure vector; fake-airdrop phishing is the bigger 2026 trend. Quietdrop — soft pain.
- **MEV / sandwich:** record sandwich activity on BSC; wallets now route privately by default; FHE cannot fix the public mempool.
- **Rug pulls / drainers:** huge, but privacy is not the fix.
- **Undercollateralised credit / proof of income:** taken (veilline, gorah).
- **Governance, treasury, vesting, escrow, payroll, payments, prediction markets, launch auctions:** all taken in the Zama track.

---

## F. Conclusion — what the evidence supports

1. **The biggest DeFi venue on BNB Chain is lending** (Venus ~$1B, Lista; BNB Chain >99% of Venus deposits).
2. **The most expensive moment for a lending user is liquidation**, and it happens in cascades: Dec 4–5, 2026 — **$13.6M repaid across 3,095 liquidations in about two hours** on Venus Core Pool; **$18.6M collateral seized Dec 3–5**.
3. **The borrower pays a ~10% bonus** on top of losing collateral; academic work says the design favours liquidators over borrowers.
4. **The privacy fix for the health factor is taken** (CipherLend; GhostLend prior art). **The bonus is not** — no entry does liquidation auctions.
5. **Surplus is the only idea that:**
   - addresses a bottleneck where the user loses money **in the moment** (the bonus),
   - needs FHE as the mechanism (sealed bids; public bids break the auction),
   - has an empty lane (0 of 123 entries),
   - and can be measured with a real number (≈$1.36M of bonuses in the Dec 4–5 Venus crash).

---

## Sources

- HackQuest — BNB Privacy Hackathon: https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon
- BNB Chain blog — Introducing the BNB Chain Privacy Hackathon: https://www.bnbchain.org/en/blog/introducing-the-bnb-chain-privacy-hackathon-with-65-000-in-base-prizes
- Zama — Developer Program Season 6: https://www.zama.org/post/zama-developer-program-mainnet-season-6-build-confidential-finance-on-bnb-chain
- Venus Monthly Report: November 2026: https://community.venus.io/t/venus-monthly-report-november-2026/6084
- Venus — December 2026 Post-Quantum Crash Review: https://community.venus.io/t/venus-december-2026-post-quantum-crash-review/6085
- Venus Monthly Report: August 2026: https://community.venus.io/t/venus-monthly-report-august-2026/5941
- Venus docs — Liquidations: https://docs-v4.venus.io/guides/liquidation
- Venus X thread on close factor / liquidation: https://x.com/VenusProtocol/status/2039282517853802978
- Qin et al., An Empirical Study of DeFi Liquidations (arXiv 2106.06389): https://arxiv.org/abs/2106.06389
- A Flash(bot) in the Pan (arXiv 2206.04185): https://arxiv.org/abs/2206.04185
- Mitigating DeFi Liquidations with Reversible Call Options (arXiv 2303.15162): https://arxiv.org/abs/2303.15162
- 1inch DeFi survey: https://1inch.com/blog/post/1inch-defi-survey
- Ipsos / DeFi Education Fund survey: https://www.kucoin.com/news/flash/ipsos-survey-reveals-low-trust-in-defi-compared-to-banks-in-the-u-s
- Web3Privacy Now — State of Decentralized Privacy 2026: https://paragraph.com/@web3privacy-now/state-of-decentralized-privacy-2026
- Inco — Privacy Isn't a Tech Problem, It's a UX Problem: https://www.inco.org/blog/onchain-privacy-ux
- WEPIN — Onchain privacy present and future: https://www.wepin.io/en/blog/onchain-privacy-present-and-future
- Coinpaprika — BNB Chain ecosystem (DefiLlama data): https://coinpaprika.com/education/bnb-chain-ecosystem
- VanEck — BNB Chain and the Rise of On-Chain Finance (June 2026): https://www.vaneck.com/us/en/webinar-registration/bnb-chain-and-the-rise-of-on-chain-finance-june-2026.pdf
- Venus governance — exit from Arbitrum/Base/zkSync: https://www.cryptotimes.io/2026/12/21/venus-protocol-plans-four-week-exit-from-arbitrum-base-and-zksync/
- CertiK Hack3D H1 2026 (via hoge.gg summary): https://hoge.gg/crypto-phishing-2026-fewer-nets-bigger-fish/
- $25.6M whale phishing drain: https://cryptorank.io/news/feed/b7cde-crypto-whale-loses-25-6-million-hack
- GMGN / copy trading: https://copytradehq.com/gmgn
- SecureBlitz — smart money wallets 2026: https://secureblitz.com/why-smart-money-wallets-moved-to-on-chain-terminals/
