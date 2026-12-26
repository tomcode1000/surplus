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

  async function deployFixture() {
    const [deployer, alice, bob, carol, dave] = await viem.getWalletClients();
    const collateral = await viem.deployContract('MockToken', ['Mock BNB', 'mBNB', 18]);
    const debt = await viem.deployContract('MockToken', ['Mock USD', 'mUSD', 18]);
    // 1 mBNB = 100 mUSD, WAD.
    const oracle = await viem.deployContract('MockOracle', [100n * WAD]);
    const pool = await viem.deployContract('LendingPool', [collateral.address, debt.address, oracle.address]);
    const auctionAddress = await pool.read.auction();
    const auction = await viem.getContractAt('LiquidationAuction', auctionAddress);

    // dave is the supplier: 10,000 mUSD of liquidity.
    await debt.write.mint([dave.account.address, parseUnits('10000', 18)]);
    await debt.write.approve([pool.address, parseUnits('10000', 18)], { account: dave.account });
    await pool.write.depositSupply([parseUnits('10000', 18)], { account: dave.account });

    // bob, carol and dave are liquidators: each bid locks the repay amount in the auction.
    for (const w of [bob, carol, dave]) {
      await debt.write.mint([w.account.address, parseUnits('1000', 18)]);
      await debt.write.approve([auction.address, parseUnits('1000', 18)], { account: w.account });
    }

    return { deployer, alice, bob, carol, dave, collateral, debt, oracle, pool, auction };
  }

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

  async function bid(
    f: Awaited<ReturnType<typeof deployFixture>>,
    id: bigint,
    bidder: { account: Account },
    giveBack: bigint,
  ) {
    const encrypted = await fhevm.helpers.encryptUint128({
      value: giveBack,
      contractAddress: f.auction.address,
      userAddress: bidder.account.address,
    });
    await f.auction.write.submitBid([id, encrypted.externalEuint128, encrypted.inputProof], {
      account: bidder.account,
    });
  }

  async function revealAndSettle(f: Awaited<ReturnType<typeof deployFixture>>, id: bigint) {
    await networkHelpers.time.increase(601);
    await f.auction.write.close([id]);
    const a = await f.auction.read.getAuction([id]);
    const bidHandle = a[7];
    const bidderHandle = a[8];
    const bidProof = await fhevm.helpers.decryptPublicUint128WithSignatures({ euint128: bidHandle });
    const bidderProof = await fhevm.helpers.decryptPublicAddressWithSignatures({ eaddress: bidderHandle });
    return { bidHandle, bidderHandle, bidProof, bidderProof };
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

  async function settleAll(f: Awaited<ReturnType<typeof deployFixture>>, id: bigint) {
    const { bidProof, bidderProof } = await revealAndSettle(f, id);
    return f.auction.write.settle([id, proofArgs(bidProof), proofArgs(bidderProof)]);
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
    await networkHelpers.time.increase(365 * 24 * 60 * 60);
    await pool.write.accrue();
    // 5% APR on 500 over a year: about 525.
    near(await pool.read.debtOf([alice.account.address]), parseUnits('525', 18), 10n ** 15n);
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

  void it('sealed bids: the highest give-back wins and the borrower keeps the surplus', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, dave, collateral, debt, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    const id = 1n;
    const opened = await auction.read.getAuction([id]);
    const repay = opened[1];
    const bonus = (repay * 1000n) / 10000n;

    // Bids are encrypted: 10, 18 and 5 mUSD given back to alice.
    await bid(f, id, bob, parseUnits('10', 18));
    await bid(f, id, carol, parseUnits('18', 18));
    await bid(f, id, dave, parseUnits('5', 18));

    // Before close nothing is readable: the stored handles are ciphertext handles.
    const before = await auction.read.getAuction([id]);
    assert.notEqual(before[7], zeroHash);
    assert.equal(before[4], false); // not closed

    const { bidProof, bidderProof } = await revealAndSettle(f, id);
    assert.equal(bidProof.clearValue, parseUnits('18', 18));
    assert.equal(bidderProof.clearValue.toLowerCase(), carol.account.address.toLowerCase());

    // carol's deposit already sits in the auction: she needs no approval or balance to settle.
    const carolDebtBefore = await debt.read.balanceOf([carol.account.address]);
    const aliceBefore = await collateral.read.balanceOf([alice.account.address]);
    const carolBefore = await collateral.read.balanceOf([carol.account.address]);

    await auction.write.settle([
      id,
      {
        handles: bidProof.checkSignaturesArgs.handlesList,
        cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts,
        proof: bidProof.checkSignaturesArgs.decryptionProof,
      },
      {
        handles: bidderProof.checkSignaturesArgs.handlesList,
        cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts,
        proof: bidderProof.checkSignaturesArgs.decryptionProof,
      },
    ]);

    // alice: 250 debt repaid, 5.5 mBNB seized, 0.36 mBNB (18 mUSD at 50) returned as the rebate.
    near(await pool.read.debtOf([alice.account.address]), parseUnits('500', 18) - repay, 10n ** 15n); // settlement accrues ~10 minutes of interest first
    const price = 50n * WAD;
    const totalSeized = ((repay + bonus) * WAD) / price;
    const rebate = (parseUnits('18', 18) * WAD) / price;
    near(await collateral.read.balanceOf([alice.account.address]), aliceBefore + rebate);
    // carol: paid the debt, received the seized collateral minus alice's rebate.
    near(await collateral.read.balanceOf([carol.account.address]), carolBefore + totalSeized - rebate);
    // her deposit paid the debt; only the unused remainder (rounding) came back
    near(await debt.read.balanceOf([carol.account.address]), carolDebtBefore, 10n ** 14n);

    const settled = await auction.read.getAuction([id]);
    assert.equal(settled[5], true); // settled
    assert.equal(settled[9].toLowerCase(), carol.account.address.toLowerCase()); // winner
    assert.equal(settled[10], parseUnits('18', 18)); // winning bid
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
  });

  void it('a bid above the bonus is capped at the bonus', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    const opened = await f.auction.read.getAuction([1n]);
    await bid(f, 1n, f.bob, parseUnits('999', 18)); // more than the ~25 mUSD bonus
    const { bidProof } = await revealAndSettle(f, 1n);
    assert.equal(bidProof.clearValue, opened[2]); // capped at the bonus that exists
  });

  void it('ties go to the first bidder (strict gt)', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, parseUnits('18', 18));
    await bid(f, 1n, f.carol, parseUnits('18', 18));
    const { bidderProof } = await revealAndSettle(f, 1n);
    assert.equal(bidderProof.clearValue.toLowerCase(), f.bob.account.address.toLowerCase());
  });

  void it('a bid after the deadline reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await networkHelpers.time.increase(601);
    await assert.rejects(bid(f, 1n, f.bob, parseUnits('10', 18)), /bidding ended/);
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
    await bid(f, 1n, f.bob, parseUnits('10', 18));
    const { bidHandle, bidderHandle, bidProof, bidderProof } = await revealAndSettle(f, 1n);
    const forged = { ...bidProof.checkSignaturesArgs, decryptionProof: '0x1234' as const };
    await assert.rejects(
      f.auction.write.settle([
        1n,
        {
          handles: [bidHandle],
          cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts,
          proof: forged.decryptionProof,
        },
        {
          handles: [bidderHandle],
          cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts,
          proof: bidderProof.checkSignaturesArgs.decryptionProof,
        },
      ]),
    );
  });

  void it('settle with the wrong handle reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, parseUnits('10', 18));
    const { bidderHandle, bidProof, bidderProof } = await revealAndSettle(f, 1n);
    await assert.rejects(
      f.auction.write.settle([
        1n,
        {
          handles: [zeroHash],
          cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts,
          proof: bidProof.checkSignaturesArgs.decryptionProof,
        },
        {
          handles: [bidderHandle],
          cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts,
          proof: bidderProof.checkSignaturesArgs.decryptionProof,
        },
      ]),
      /wrong bid handle/,
    );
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
    await bid(f, 1n, f.bob, parseUnits('10', 18));
    await networkHelpers.time.increase(601);
    await assert.rejects(f.auction.write.cancelExpired([1n]), /has bids/);
  });

  void it('a second close reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, parseUnits('10', 18));
    await revealAndSettle(f, 1n);
    await assert.rejects(f.auction.write.close([1n]), /closed/);
  });

  void it('a bid after close reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, parseUnits('10', 18));
    await networkHelpers.time.increase(601);
    await f.auction.write.close([1n]);
    await assert.rejects(bid(f, 1n, f.carol, parseUnits('12', 18)), /closed/);
  });

  void it('settle twice reverts', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    await bid(f, 1n, f.bob, parseUnits('10', 18));
    const { bidProof, bidderProof } = await revealAndSettle(f, 1n);
    const args = [
      1n,
      {
        handles: bidProof.checkSignaturesArgs.handlesList,
        cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts,
        proof: bidProof.checkSignaturesArgs.decryptionProof,
      },
      {
        handles: bidderProof.checkSignaturesArgs.handlesList,
        cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts,
        proof: bidderProof.checkSignaturesArgs.decryptionProof,
      },
    ] as const;
    await f.auction.write.settle(args);
    await assert.rejects(f.auction.write.settle(args), /not closed/);
  });

  void it('the borrower receives exactly the give-back share of the bonus', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, collateral, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    const opened = await auction.read.getAuction([1n]);
    const repay = opened[1]; // ~250 mUSD
    const maxGiveBack = opened[2]; // ~25 mUSD (10% of repay)
    const giveBack = (maxGiveBack * 70n) / 100n; // the winning bid returns 70% of the bonus
    await bid(f, 1n, bob, giveBack);
    const { bidProof, bidderProof } = await revealAndSettle(f, 1n);
    assert.equal(bidProof.clearValue, giveBack);
    const aliceBefore = await collateral.read.balanceOf([alice.account.address]);
    const bobBefore = await collateral.read.balanceOf([bob.account.address]);
    await auction.write.settle([
      1n,
      {
        handles: bidProof.checkSignaturesArgs.handlesList,
        cleartext: bidProof.checkSignaturesArgs.abiEncodedCleartexts,
        proof: bidProof.checkSignaturesArgs.decryptionProof,
      },
      {
        handles: bidderProof.checkSignaturesArgs.handlesList,
        cleartext: bidderProof.checkSignaturesArgs.abiEncodedCleartexts,
        proof: bidderProof.checkSignaturesArgs.decryptionProof,
      },
    ]);
    const price = 50n * WAD;
    const bonus = (repay * 1000n) / 10000n;
    const totalSeized = ((repay + bonus) * WAD) / price;
    const rebate = (giveBack * WAD) / price;
    near(await collateral.read.balanceOf([alice.account.address]), aliceBefore + rebate);
    near(await collateral.read.balanceOf([bob.account.address]), bobBefore + totalSeized - rebate);
    // the borrower kept 70% of the bonus
    near(rebate * 100n, (bonus * WAD * 70n) / price, 10n ** 12n);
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
    const bonus = opened[2];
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
      // every give-back is below the winner's, spread across the bonus
      const giveBack = k === WINNER ? (bonus * 95n) / 100n : (bonus * BigInt((k * 37) % 90)) / 100n;
      if (k === WINNER) winnerAddress = addr;
      const encrypted = await fhevm.helpers.encryptUint128({
        value: giveBack,
        contractAddress: f.auction.address,
        userAddress: addr,
      });
      const hash = await f.auction.write.submitBid([1n, encrypted.externalEuint128, encrypted.inputProof], {
        account: addr,
      });
      gas.push((await publicClient.getTransactionReceipt({ hash })).gasUsed);
    }

    const { bidProof, bidderProof } = await revealAndSettle(f, 1n);
    assert.equal(bidProof.clearValue, (bonus * 95n) / 100n);
    assert.equal(bidderProof.clearValue.toLowerCase(), winnerAddress.toLowerCase());
    // one running best is kept, not a list: the cost of a bid does not grow with the number of bidders
    assert.ok(gas[N - 1] <= gas[1], `bid #100 used ${gas[N - 1].toString()} gas, bid #2 used ${gas[1].toString()}`);
  });

  // ---------------------------------------------------------------------
  // An auction can always finish: no stuck loans, no stuck deposits
  // ---------------------------------------------------------------------

  void it('a wallet that cannot pay the debt cannot bid', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    const [, , , , , empty] = await viem.getWalletClients();
    await assert.rejects(bid(f, 1n, empty, parseUnits('25', 18)));
    assert.equal((await f.auction.read.getAuction([1n]))[6], false); // no bid recorded
  });

  void it('a winner who empties its wallet after bidding still settles from the locked deposit', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, debt, collateral, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    const repay = (await auction.read.getAuction([1n]))[1];
    await bid(f, 1n, bob, parseUnits('20', 18));
    assert.equal(await auction.read.deposits([1n, bob.account.address]), repay);
    // bob revokes the approval and sends every mUSD away
    await debt.write.approve([auction.address, 0n], { account: bob.account });
    await debt.write.transfer([carol.account.address, await debt.read.balanceOf([bob.account.address])], {
      account: bob.account,
    });
    const before = await collateral.read.balanceOf([alice.account.address]);
    await settleAll(f, 1n);
    assert.equal((await auction.read.getAuction([1n]))[5], true);
    assert.ok((await collateral.read.balanceOf([alice.account.address])) > before); // alice got her rebate
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
  });

  void it('losing bidders take their deposit back after settlement, once', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, dave, debt, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, parseUnits('10', 18));
    await bid(f, 1n, carol, parseUnits('18', 18));
    await bid(f, 1n, dave, parseUnits('5', 18));
    await assert.rejects(auction.write.withdrawDeposit([1n], { account: bob.account }), /not settled/);
    const bobBefore = await debt.read.balanceOf([bob.account.address]);
    const daveBefore = await debt.read.balanceOf([dave.account.address]);
    await settleAll(f, 1n);
    const repay = (await auction.read.getAuction([1n]))[1];
    await auction.write.withdrawDeposit([1n], { account: bob.account });
    await auction.write.withdrawDeposit([1n], { account: dave.account });
    assert.equal(await debt.read.balanceOf([bob.account.address]), bobBefore + repay);
    assert.equal(await debt.read.balanceOf([dave.account.address]), daveBefore + repay);
    await assert.rejects(auction.write.withdrawDeposit([1n], { account: bob.account }), /no deposit/);
    // the winner's deposit paid the debt: nothing left to withdraw
    await assert.rejects(auction.write.withdrawDeposit([1n], { account: carol.account }), /no deposit/);
    // the auction holds no leftover tokens
    assert.equal(await debt.read.balanceOf([auction.address]), 0n);
  });

  void it('bidding twice locks the deposit only once', async function () {
    const f = await liquidatableFixture();
    await f.pool.write.openAuction([f.alice.account.address]);
    const repay = (await f.auction.read.getAuction([1n]))[1];
    const before = await f.debt.read.balanceOf([f.bob.account.address]);
    await bid(f, 1n, f.bob, parseUnits('5', 18));
    await bid(f, 1n, f.bob, parseUnits('15', 18));
    assert.equal(await f.debt.read.balanceOf([f.bob.account.address]), before - repay);
    const { bidProof } = await revealAndSettle(f, 1n);
    assert.equal(bidProof.clearValue, parseUnits('15', 18)); // the higher of its two bids counts
  });

  void it('the price keeps falling during the auction: settlement still finishes and the winner takes what exists', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, collateral, pool, oracle } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, parseUnits('20', 18));
    // 50 -> 20 mUSD per mBNB: 10 mBNB (200 mUSD) no longer covers ~250 repaid + 25 bonus
    await oracle.write.setPrice([20n * WAD]);
    const aliceBefore = await collateral.read.balanceOf([alice.account.address]);
    const bobBefore = await collateral.read.balanceOf([bob.account.address]);
    await settleAll(f, 1n);
    assert.equal(await pool.read.collateralOf([alice.account.address]), 0n);
    assert.equal(await collateral.read.balanceOf([bob.account.address]), bobBefore + 10n * WAD);
    assert.equal(await collateral.read.balanceOf([alice.account.address]), aliceBefore); // no surplus existed
    assert.equal(await pool.read.activeAuction([alice.account.address]), 0n);
  });

  void it('a borrower who tops up during the auction is not liquidated and every deposit comes back', async function () {
    const f = await liquidatableFixture();
    const { alice, bob, carol, debt, collateral, pool, auction } = f;
    await pool.write.openAuction([alice.account.address]);
    await bid(f, 1n, bob, parseUnits('10', 18));
    await bid(f, 1n, carol, parseUnits('18', 18));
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
    assert.equal((await auction.read.getAuction([1n]))[10], 0n); // no winning give-back recorded
    await auction.write.withdrawDeposit([1n], { account: bob.account });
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
    await bid(f, 1n, f.bob, parseUnits('1', 18));
    await networkHelpers.time.increase(601);
    await assert.rejects(f.auction.write.fallbackLiquidate([1n], { account: f.carol.account }), /has bids/);
  });
});
