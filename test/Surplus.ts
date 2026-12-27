import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { parseUnits, zeroHash, type Account } from 'viem';

const WAD = 10n ** 18n;

// Interest accrues every second, so amounts that pass through the index can differ by a few wei.
function near(actual: bigint, expected: bigint, tol = 10n ** 12n) {
  const diff = actual > expected ? actual - expected : expected - actual;
  assert.ok(diff <= tol, `expected ~${String(expected)}, got ${String(actual)} (diff ${String(diff)})`);
}

void describe('Surplus', async function () {
  const connection = await network.create();
  const { viem, fhevm, networkHelpers } = connection;

  // The give-back is paid in a confidential stablecoin with 6 decimals (Zama's cUSDC on testnet).
  const usd6 = (v: string) => parseUnits(v, 6);
  const FOREVER = 2n ** 47n; // operator approval that never expires (uint48)

  async function deployFixture() {
    const [deployer, alice, bob, carol, dave] = await viem.getWalletClients();
    const collateral = await viem.deployContract('MockToken', ['Mock BNB', 'mBNB', 18]);
    const debt = await viem.deployContract('MockToken', ['Mock USD', 'mUSD', 18]);
    const cusdc = await viem.deployContract('MockConfidentialToken', ['Confidential USDC (Mock)', 'cUSDCMock']);
    // 1 mBNB = 100 mUSD, WAD.
    const oracle = await viem.deployContract('MockOracle', [100n * WAD]);
    const pool = await viem.deployContract('LendingPool', [
      collateral.address,
      debt.address,
      oracle.address,
      cusdc.address,
    ]);
    const auctionAddress = await pool.read.auction();
    const auction = await viem.getContractAt('LiquidationAuction', auctionAddress);

    // dave is the supplier: 10,000 mUSD of liquidity.
    await debt.write.mint([dave.account.address, parseUnits('10000', 18)]);
    await debt.write.approve([pool.address, parseUnits('10000', 18)], { account: dave.account });
    await pool.write.depositSupply([parseUnits('10000', 18)], { account: dave.account });

    // bob, carol and dave are liquidators: each first bid locks the repay amount (mUSD) and the
    // largest possible give-back (cUSDC) in the auction.
    for (const w of [bob, carol, dave]) {
      await debt.write.mint([w.account.address, parseUnits('1000', 18)]);
      await debt.write.approve([auction.address, parseUnits('1000', 18)], { account: w.account });
      await cusdc.write.mint([w.account.address, usd6('1000')]);
      await cusdc.write.setOperator([auction.address, Number(FOREVER)], { account: w.account });
    }

    return { deployer, alice, bob, carol, dave, collateral, debt, cusdc, oracle, pool, auction };
  }
  type F = Awaited<ReturnType<typeof deployFixture>>;

  // alice deposits 10 mBNB (worth 1000 mUSD) and borrows 500 mUSD.
  async function borrowFixture() {
    const f = await deployFixture();
    const { alice, collateral, pool } = f;
    await collateral.write.mint([alice.account.address, 10n * WAD]);
    await collateral.write.approve([pool.address, 10n * WAD], { account: alice.account });
    await pool.write.depositCollateral([10n * WAD], { account: alice.account });
    await pool.write.borrow([parseUnits('500', 18)], { account: alice.account });
    return f;
  }

  // alice's loan goes underwater: price 100 -> 50 mUSD per mBNB.
  async function liquidatableFixture() {
    const f = await borrowFixture();
    await f.oracle.write.setPrice([50n * WAD]);
    return f;
  }

  /** A sealed bid: `giveBack` in cUSDC units (6 decimals), encrypted for this bidder and the auction. */
  async function bid(f: F, id: bigint, bidder: { account: Account } | `0x${string}`, giveBack: bigint) {
    const address = typeof bidder === 'string' ? bidder : bidder.account.address;
    const encrypted = await fhevm.helpers.encryptUint64({
      value: giveBack,
      contractAddress: f.auction.address,
      userAddress: address,
    });
    return f.auction.write.submitBid([id, encrypted.externalEuint64, encrypted.inputProof], {
      account: typeof bidder === 'string' ? bidder : bidder.account,
    });
  }

  /** Close after the window and get the KMS proof for the winner's address (the only value revealed). */
  async function reveal(f: F, id: bigint) {
    await networkHelpers.time.increase(601);
    await f.auction.write.close([id]);
    const a = await f.auction.read.getAuction([id]);
    const bidderHandle = a[8];
    const bidderProof = await fhevm.helpers.decryptPublicAddressWithSignatures({ eaddress: bidderHandle });
    return { bidHandle: a[7], bidderHandle, bidderProof };
  }

  type PublicProof = {
    checkSignaturesArgs: {
      handlesList: `0x${string}`[];
      abiEncodedCleartexts: `0x${string}`;
      decryptionProof: `0x${string}`;
    };
  };
  function proofArgs(p: PublicProof) {
    return {
      handles: p.checkSignaturesArgs.handlesList,
      cleartext: p.checkSignaturesArgs.abiEncodedCleartexts,
      proof: p.checkSignaturesArgs.decryptionProof,
    };
  }

  async function settleAll(f: F, id: bigint) {
    const { bidderProof } = await reveal(f, id);
    await f.auction.write.settle([id, proofArgs(bidderProof)]);
    return bidderProof.clearValue.toLowerCase();
  }

  // Tests move the chain clock forward (about a month in all), so a user-decryption request starts now
  // by the wall clock and stays valid for the longest window the SDK allows.
  function validity() {
    return { validity: { startTimestamp: BigInt(Math.floor(Date.now() / 1000) - 60), durationDays: 365n } };
  }

  /** What the borrower received, decrypted the way only the borrower (or the winner) can. */
  async function giveBackSeenBy(f: F, id: bigint, who: { account: Account }) {
    const handle = (await f.auction.read.getAuction([id]))[10];
    return fhevm.helpers.decryptUint64({
      euint64: handle,
      contractAddress: f.auction.address,
      userAddress: who.account.address,
      options: validity(),
    });
  }

  /** A cUSDC balance, decrypted by its holder. */
  async function cusdcOf(f: F, who: { account: Account }) {
    const handle = await f.cusdc.read.confidentialBalanceOf([who.account.address]);
    if (handle === zeroHash) return 0n;
    return fhevm.helpers.decryptUint64({
      euint64: handle,
      contractAddress: f.cusdc.address,
      userAddress: who.account.address,
      options: validity(),
    });
  }

  void it('supplier deposits and withdraws', async function () {
    const { dave, pool } = await deployFixture();
    near(await pool.read.suppliedOf([dave.account.address]), parseUnits('10000', 18));
    await pool.write.withdrawSupply([await pool.read.supplyShares([dave.account.address])], { account: dave.account });
    assert.equal(await pool.read.suppliedOf([dave.account.address]), 0n);
  });

  void it('interest accrues on a borrow', async function () {
    const { alice, pool } = await borrowFixture();
    near(await pool.read.debtOf([alice.account.address]), parseUnits('500', 18));
    await networkHelpers.time.increase(30 * 24 * 60 * 60);
    await pool.write.accrue();
    // 5% APR on 500 over 30 days: 500 * (1 + 0.05 * 30 / 365) = about 502.05.
    near(
      await pool.read.debtOf([alice.account.address]),
      (parseUnits('500', 18) * (365n * 100n + 5n * 30n)) / (365n * 100n),
      10n ** 15n,
    );
  });

  void it('borrow within LTV works, above LTV reverts', async function () {
    const { alice, pool } = await borrowFixture();
    near(await pool.read.debtOf([alice.account.address]), parseUnits('500', 18));
    // 10 mBNB = 1000 mUSD, 60% LTV = 600. Borrowing 300 more (800 total) exceeds it.
    await assert.rejects(pool.write.borrow([parseUnits('300', 18)], { account: alice.account }));
  });

  void it('health factor is healthy before the drop and below 1 after', async function () {
    const { alice, pool } = await borrowFixture();
    assert.equal(await pool.read.healthFactor([alice.account.address]), (1400n * WAD) / 1000n); // 1000 * 70% / 500
    await assert.rejects(pool.write.openAuction([alice.account.address]), /healthy/);
  });

  void it('price drop opens an auction with a 50% close factor and 10% bonus', async function () {
    const { alice, pool, auction } = await liquidatableFixture();
    assert.equal(await pool.read.healthFactor([alice.account.address]), (700n * WAD) / 1000n); // 500 * 70% / 500
    await pool.write.openAuction([alice.account.address]);
    const a = await auction.read.getAuction([1n]);
    assert.equal(a[0].toLowerCase(), alice.account.address.toLowerCase());
    near(a[1], parseUnits('250', 18)); // 50% of 500
    near(a[2], parseUnits('25', 18)); // 10% bonus
    assert.equal(await pool.read.activeAuction([alice.account.address]), 1n);
  });

  void it('a borrower cannot withdraw collateral while an auction is active', async function () {
    const { alice, pool } = await liquidatableFixture();
    await pool.write.openAuction([alice.account.address]);
    await assert.rejects(pool.write.withdrawCollateral([1n], { account: alice.account }), /auction active/);
  });

  void it('sealed bids: the highest give-back wins and the borrower receives it in cUSDC', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, dave, collateral, debt, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    const id = 1n;
    const repay = (await auction.read.getAuction([id]))[1];
    const bonus = (repay * 1000n) / 10000n;

    // Bids are encrypted: 10, 18 and 5 cUSDC given back to alice.
    await bid(f, id, bob, usd6('10'));
    await bid(f, id, carol, usd6('18'));
    await bid(f, id, dave, usd6('5'));

    // Before close nothing is readable: the stored handles are ciphertext handles.
    const before = await auction.read.getAuction([id]);
    assert.notEqual(before[7], zeroHash);
    assert.equal(before[4], false); // not closed

    const { bidderProof } = await reveal(f, id);
    assert.equal(bidderProof.clearValue.toLowerCase(), carol.account.address.toLowerCase());

    const carolDebtBefore = await debt.read.balanceOf([carol.account.address]);
    const aliceCollBefore = await collateral.read.balanceOf([alice.account.address]);
    const carolCollBefore = await collateral.read.balanceOf([carol.account.address]);
    await auction.write.settle([id, proofArgs(bidderProof)]);

    // alice: 250 debt repaid, and 18 cUSDC received, encrypted.
    near(await pool.read.debtOf([alice.account.address]), parseUnits('500', 18) - repay, 10n ** 15n);
    assert.equal(await giveBackSeenBy(f, id, alice), usd6('18'));
    assert.equal(await cusdcOf(f, alice), usd6('18'));
    assert.equal(await collateral.read.balanceOf([alice.account.address]), aliceCollBefore); // paid in cUSDC, not collateral
    // carol: repaid the debt from her deposit and took the collateral for the repayment plus the whole bonus
    const totalSeized = ((repay + bonus) * WAD) / (50n * WAD);
    near(await collateral.read.balanceOf([carol.account.address]), carolCollBefore + totalSeized);
    near(await debt.read.balanceOf([carol.account.address]), carolDebtBefore, 10n ** 14n);

    const settled = await auction.read.getAuction([id]);
    assert.equal(settled[5], true); // settled
    assert.equal(settled[9].toLowerCase(), carol.account.address.toLowerCase()); // winner
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
  });

  void it('the winning give-back stays encrypted: only the borrower and the winner can read it', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, dave, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, usd6('10'));
    await bid(f, 1n, carol, usd6('18'));
    await settleAll(f, 1n);
    const a = await auction.read.getAuction([1n]);
    // nothing about the bids was made public: only the winner's address handle
    await assert.rejects(fhevm.helpers.decryptPublicUint64WithSignatures({ euint64: a[7] }));
    await assert.rejects(fhevm.helpers.decryptPublicUint64WithSignatures({ euint64: a[10] }));
    // the borrower and the winner can decrypt the give-back; a losing bidder and a bystander cannot
    assert.equal(await giveBackSeenBy(f, 1n, alice), usd6('18'));
    assert.equal(await giveBackSeenBy(f, 1n, carol), usd6('18'));
    await assert.rejects(giveBackSeenBy(f, 1n, bob));
    await assert.rejects(giveBackSeenBy(f, 1n, dave));
  });

  void it('a bid above the bonus is capped at the bonus', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    const maxGiveBack = (await f.auction.read.getAuction([1n]))[2];
    await bid(f, 1n, f.bob, usd6('999')); // more than the ~25 bonus
    await settleAll(f, 1n);
    assert.equal(await giveBackSeenBy(f, 1n, f.alice), maxGiveBack / 10n ** 12n); // capped at the bonus that exists
  });

  void it('ties go to the first bidder (strict gt)', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('18'));
    await bid(f, 1n, f.carol, usd6('18'));
    assert.equal(await settleAll(f, 1n), f.bob.account.address.toLowerCase());
  });

  void it('a bid after the deadline reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await networkHelpers.time.increase(601);
    await assert.rejects(bid(f, 1n, f.bob, usd6('10')), /bidding ended/);
  });

  void it('close with no bids reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await networkHelpers.time.increase(601);
    await assert.rejects(f.auction.write.close([1n]), /no bids/);
  });

  void it('settle with a forged proof reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('10'));
    const { bidderHandle, bidderProof } = await reveal(f, 1n);
    await assert.rejects(
      f.auction.write.settle([
        1n,
        { handles: [bidderHandle], cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts, proof: '0x1234' },
      ]),
    );
  });

  void it('settle with the wrong handle reverts (the winning bid handle is not accepted)', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('10'));
    const { bidHandle, bidderProof } = await reveal(f, 1n);
    for (const h of [zeroHash, bidHandle]) {
      await assert.rejects(
        f.auction.write.settle([1n, { ...proofArgs(bidderProof), handles: [h] }]),
        /wrong bidder handle/,
      );
    }
  });

  void it('VenusPriceSource reads Venus oracle and applies the demo drill', async function () {
    const [, other] = await viem.getWalletClients();
    const venusOracle = await viem.deployContract('MockVenusOracle', [400n * WAD]);
    const src = await viem.deployContract('VenusPriceSource', [
      venusOracle.address,
      '0x10d63B1203E5A0719AbbE927C8BFc87135b2F129',
    ]);
    assert.equal(await src.read.price(), 400n * WAD);
    await src.write.setDrillBps([6000n]); // 60% of $400 = $240
    assert.equal(await src.read.price(), 240n * WAD);
    await assert.rejects(src.write.setDrillBps([5000n], { account: other.account }), /not owner/);
    await assert.rejects(src.write.setDrillBps([0n]), /bad drill/);
  });

  void it('an expired auction with no bids can be cancelled and the loan auctioned again', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await assert.rejects(f.auction.write.cancelExpired([1n]), /bidding open/);
    await networkHelpers.time.increase(601);
    await f.auction.write.cancelExpired([1n]);
    assert.equal(await f.pool.read.activeAuction([f.alice.account.address]), 0n);
    // the loan is still underwater, so a fresh auction can open
    await f.pool.write.openAuction([f.alice.account.address]);
    assert.equal(await f.pool.read.activeAuction([f.alice.account.address]), 2n);
  });

  void it('an auction with a bid cannot be cancelled', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('10'));
    await networkHelpers.time.increase(601);
    await assert.rejects(f.auction.write.cancelExpired([1n]), /has bids/);
  });

  void it('a second close reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('10'));
    await reveal(f, 1n);
    await assert.rejects(f.auction.write.close([1n]), /closed/);
  });

  void it('a bid after close reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('10'));
    await networkHelpers.time.increase(601);
    await f.auction.write.close([1n]);
    await assert.rejects(bid(f, 1n, f.carol, usd6('12')), /closed/);
  });

  void it('settle twice reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('10'));
    const { bidderProof } = await reveal(f, 1n);
    await f.auction.write.settle([1n, proofArgs(bidderProof)]);
    await assert.rejects(f.auction.write.settle([1n, proofArgs(bidderProof)]), /not closed/);
  });

  void it('the borrower receives exactly the winning share of the bonus', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, collateral, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    const opened = await auction.read.getAuction([1n]);
    const bonusUnits = opened[2] / 10n ** 12n; // ~25 cUSDC
    const giveBack = (bonusUnits * 70n) / 100n; // the winning bid returns 70% of the bonus
    await bid(f, 1n, bob, giveBack);
    const bobBefore = await collateral.read.balanceOf([bob.account.address]);
    await settleAll(f, 1n);
    assert.equal(await giveBackSeenBy(f, 1n, alice), giveBack);
    const totalSeized = ((opened[1] + (opened[1] * 1000n) / 10000n) * WAD) / (50n * WAD);
    near(await collateral.read.balanceOf([bob.account.address]), bobBefore + totalSeized);
    // bob paid alice 70% of the bonus from his escrow and keeps the other 30% there
    await auction.write.withdrawDeposit([1n], { account: bob.account });
    assert.equal(await cusdcOf(f, bob), usd6('1000') - giveBack);
  });

  void it('zero-amount calls revert', async function () {
    const { alice, pool } = await borrowFixture();
    await assert.rejects(pool.write.depositCollateral([0n], { account: alice.account }), /zero amount/);
    await assert.rejects(pool.write.borrow([0n], { account: alice.account }), /zero amount/);
    await assert.rejects(pool.write.repay([0n], { account: alice.account }), /zero amount/);
    await assert.rejects(pool.write.withdrawCollateral([0n], { account: alice.account }), /zero amount/);
  });

  void it('repaying more than the debt reverts', async function () {
    const { alice, pool } = await borrowFixture();
    await assert.rejects(pool.write.repay([parseUnits('900', 18)], { account: alice.account }), /repay too much/);
  });

  void it('withdrawing more collateral than deposited reverts', async function () {
    const { alice, pool } = await borrowFixture();
    await assert.rejects(
      pool.write.withdrawCollateral([parseUnits('20', 18)], { account: alice.account }),
      /too much collateral/,
    );
  });

  void it('a healthy loan cannot be auctioned and a second auction on the same loan reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await assert.rejects(f.pool.write.openAuction([f.alice.account.address]), /auction active/);
  });

  void it('100 liquidators bid: the best of 100 sealed bids wins and the 100th bid costs the same as the 2nd', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    const opened = await f.auction.read.getAuction([1n]);
    const bonusUnits = opened[2] / 10n ** 12n;
    const publicClient = await viem.getPublicClient();

    const N = 100;
    const WINNER = 72; // bidder #73 holds the best give-back
    const gas: bigint[] = [];
    let winnerAddress = '';
    for (let k = 0; k < N; k++) {
      const addr: `0x${string}` = `0x${(0x5000 + k).toString(16).padStart(40, '0')}`;
      await networkHelpers.impersonateAccount(addr);
      await networkHelpers.setBalance(addr, 10n ** 18n);
      await f.debt.write.mint([addr, opened[1]]);
      await f.debt.write.approve([f.auction.address, opened[1]], { account: addr });
      await f.cusdc.write.mint([addr, bonusUnits]);
      await f.cusdc.write.setOperator([f.auction.address, Number(FOREVER)], { account: addr });
      // every give-back is below the winner's, spread across the bonus
      const giveBack = k === WINNER ? (bonusUnits * 95n) / 100n : (bonusUnits * BigInt((k * 37) % 90)) / 100n;
      if (k === WINNER) winnerAddress = addr;
      const hash = await bid(f, 1n, addr, giveBack);
      gas.push((await publicClient.getTransactionReceipt({ hash })).gasUsed);
    }

    assert.equal(await settleAll(f, 1n), winnerAddress.toLowerCase());
    assert.equal(await giveBackSeenBy(f, 1n, f.alice), (bonusUnits * 95n) / 100n);
    // one running best is kept, not a list: the cost of a bid does not grow with the number of bidders
    assert.ok(gas[N - 1] <= gas[1], `bid #100 used ${gas[N - 1].toString()} gas, bid #2 used ${gas[1].toString()}`);
  });

  // ---------------------------------------------------------------------
  // An auction can always finish: no stuck loans, no stuck deposits, no bluffing
  // ---------------------------------------------------------------------

  void it('a wallet that cannot pay the debt cannot bid', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    const [, , , , , empty] = await viem.getWalletClients();
    await assert.rejects(bid(f, 1n, empty, usd6('25')));
    assert.equal((await f.auction.read.getAuction([1n]))[6], false); // no bid recorded
  });

  void it('a bidder that has not made the auction an operator of its cUSDC cannot bid', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await f.cusdc.write.setOperator([f.auction.address, 0], { account: f.bob.account });
    await assert.rejects(bid(f, 1n, f.bob, usd6('10')), /not operator/);
  });

  void it('a bidder with no cUSDC escrows 0, so its bid counts as 0: nobody wins by bluffing', async function () {
    const f = await liquidatableFixture();
    const { alice, carol, cusdc, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    // eve can repay the debt, but holds no cUSDC at all
    const [, , , , , eve] = await viem.getWalletClients();
    await f.debt.write.mint([eve.account.address, parseUnits('1000', 18)]);
    await f.debt.write.approve([auction.address, parseUnits('1000', 18)], { account: eve.account });
    await cusdc.write.setOperator([auction.address, Number(FOREVER)], { account: eve.account }); // but holds no cUSDC
    await bid(f, 1n, eve, usd6('25')); // promises the whole bonus with nothing behind it
    await bid(f, 1n, carol, usd6('5'));
    assert.equal(await settleAll(f, 1n), carol.account.address.toLowerCase());
    assert.equal(await giveBackSeenBy(f, 1n, alice), usd6('5'));
  });

  void it('a winner who empties its wallet after bidding still settles from the locked deposit and escrow', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, debt, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    const repay = (await auction.read.getAuction([1n]))[1];
    await bid(f, 1n, bob, usd6('20'));
    assert.equal(await auction.read.deposits([1n, bob.account.address]), repay);
    assert.equal(await auction.read.hasEscrow([1n, bob.account.address]), true);
    // bob revokes everything and sends every mUSD away
    await debt.write.approve([auction.address, 0n], { account: bob.account });
    await f.cusdc.write.setOperator([auction.address, 0], { account: bob.account });
    await debt.write.transfer([carol.account.address, await debt.read.balanceOf([bob.account.address])], {
      account: bob.account,
    });
    await settleAll(f, 1n);
    assert.equal((await auction.read.getAuction([1n]))[5], true);
    assert.equal(await giveBackSeenBy(f, 1n, alice), usd6('20')); // alice still got paid
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
  });

  void it('losing bidders take their deposit and escrow back after settlement, once; the winner takes its unpaid escrow', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, dave, debt, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, usd6('10'));
    await bid(f, 1n, carol, usd6('18'));
    await bid(f, 1n, dave, usd6('5'));
    await assert.rejects(auction.write.withdrawDeposit([1n], { account: bob.account }), /not settled/);
    const bobBefore = await debt.read.balanceOf([bob.account.address]);
    const daveBefore = await debt.read.balanceOf([dave.account.address]);
    await settleAll(f, 1n);
    const repay = (await auction.read.getAuction([1n]))[1];
    await auction.write.withdrawDeposit([1n], { account: bob.account });
    await auction.write.withdrawDeposit([1n], { account: dave.account });
    await auction.write.withdrawDeposit([1n], { account: carol.account });
    assert.equal(await debt.read.balanceOf([bob.account.address]), bobBefore + repay);
    assert.equal(await debt.read.balanceOf([dave.account.address]), daveBefore + repay);
    // cUSDC: losers whole, carol paid alice 18, alice holds 18
    assert.equal(await cusdcOf(f, bob), usd6('1000'));
    assert.equal(await cusdcOf(f, dave), usd6('1000'));
    assert.equal(await cusdcOf(f, carol), usd6('1000') - usd6('18'));
    assert.equal(await cusdcOf(f, alice), usd6('18'));
    for (const w of [bob, carol, dave]) {
      await assert.rejects(auction.write.withdrawDeposit([1n], { account: w.account }), /no deposit/);
    }
    // the auction holds no leftover debt tokens
    assert.equal(await debt.read.balanceOf([auction.address]), 0n);
  });

  void it('bidding twice locks the deposit and escrow only once; the higher bid counts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    const repay = (await f.auction.read.getAuction([1n]))[1];
    const before = await f.debt.read.balanceOf([f.bob.account.address]);
    await bid(f, 1n, f.bob, usd6('5'));
    await bid(f, 1n, f.bob, usd6('15'));
    assert.equal(await f.debt.read.balanceOf([f.bob.account.address]), before - repay);
    await settleAll(f, 1n);
    assert.equal(await giveBackSeenBy(f, 1n, f.alice), usd6('15'));
    await f.auction.write.withdrawDeposit([1n], { account: f.bob.account });
    assert.equal(await cusdcOf(f, f.bob), usd6('1000') - usd6('15')); // one escrow, one payment
  });

  void it('the price keeps falling during the auction: settlement still finishes and the winner takes what exists', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, collateral, pool, oracle } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, usd6('20'));
    // 50 -> 20 mUSD per mBNB: 10 mBNB (200 mUSD) no longer covers ~250 repaid + 25 bonus
    await oracle.write.setPrice([20n * WAD]);
    const bobBefore = await collateral.read.balanceOf([bob.account.address]);
    await settleAll(f, 1n);
    assert.equal(await pool.read.collateralOf([alice.account.address]), 0n);
    assert.equal(await collateral.read.balanceOf([bob.account.address]), bobBefore + 10n * WAD);
    assert.equal(await giveBackSeenBy(f, 1n, alice), 0n); // no surplus existed, so no give-back
    await f.auction.write.withdrawDeposit([1n], { account: bob.account });
    assert.equal(await cusdcOf(f, bob), usd6('1000')); // bob's escrow comes back whole
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
  });

  void it('a partial shortfall comes off the give-back first', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, pool, oracle } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, usd6('20'));
    // 50 -> 26.5: 10 mBNB = 265 mUSD, about 10 short of ~250 repaid + 25 bonus
    await oracle.write.setPrice([(265n * WAD) / 10n]);
    await settleAll(f, 1n);
    const paid = await giveBackSeenBy(f, 1n, alice);
    // bob bid 20; he received ~10 less than repay + bonus, so alice gets ~10
    assert.ok(paid > usd6('9') && paid < usd6('10.2'), `alice got ${paid.toString()}`);
  });

  void it('a borrower who tops up during the auction is not liquidated and every deposit comes back', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, debt, collateral, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, usd6('10'));
    await bid(f, 1n, carol, usd6('18'));
    // alice adds 20 mBNB: back to health before the auction settles
    await collateral.write.mint([alice.account.address, 20n * WAD]);
    await collateral.write.approve([pool.address, 20n * WAD], { account: alice.account });
    await pool.write.depositCollateral([20n * WAD], { account: alice.account });
    assert.ok((await pool.read.healthFactor([alice.account.address])) >= WAD);
    const debtBefore = await pool.read.debtOf([alice.account.address]);
    const carolBefore = await debt.read.balanceOf([carol.account.address]);
    const repay = (await auction.read.getAuction([1n]))[1];
    await settleAll(f, 1n);
    assert.equal(await pool.read.collateralOf([alice.account.address]), 30n * WAD); // nothing seized
    assert.ok((await pool.read.debtOf([alice.account.address])) >= debtBefore); // nothing repaid
    assert.equal(await debt.read.balanceOf([carol.account.address]), carolBefore + repay); // winner refunded in full
    assert.equal((await auction.read.getAuction([1n]))[10], zeroHash); // no give-back paid
    for (const w of [bob, carol]) await auction.write.withdrawDeposit([1n], { account: w.account });
    assert.equal(await cusdcOf(f, bob), usd6('1000'));
    assert.equal(await cusdcOf(f, carol), usd6('1000'));
    assert.equal(await debt.read.balanceOf([auction.address]), 0n);
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
  });

  void it('nobody bids: anyone can liquidate at the full bonus after the window, like a market without auctions', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, collateral, debt, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    const repay = (await auction.read.getAuction([1n]))[1];
    await assert.rejects(auction.write.fallbackLiquidate([1n], { account: bob.account }), /bidding open/);
    await networkHelpers.time.increase(601);
    const aliceBefore = await collateral.read.balanceOf([alice.account.address]);
    const bobDebtBefore = await debt.read.balanceOf([bob.account.address]);
    await auction.write.fallbackLiquidate([1n], { account: bob.account });
    const bonus = (repay * 1000n) / 10000n;
    near(await collateral.read.balanceOf([bob.account.address]), ((repay + bonus) * WAD) / (50n * WAD)); // repay + full bonus
    assert.equal(await collateral.read.balanceOf([alice.account.address]), aliceBefore); // no give-back
    near(await debt.read.balanceOf([bob.account.address]), bobDebtBefore - repay, 10n ** 14n);
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
    assert.equal(await debt.read.balanceOf([auction.address]), 0n);
    await assert.rejects(auction.write.fallbackLiquidate([1n], { account: bob.account }), /closed/);
  });

  void it('the fallback is closed once anyone has bid', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, usd6('1'));
    await networkHelpers.time.increase(601);
    await assert.rejects(f.auction.write.fallbackLiquidate([1n], { account: f.carol.account }), /has bids/);
  });
});
