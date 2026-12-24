import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Surplus — BNB Smart Chain testnet deployment.
 *  - collateral: Venus's testnet TSLAB token (not ours; anyone can take some from its faucet)
 *  - price: VenusPriceSource, reading Venus's testnet oracle (with a demo-only drill multiplier)
 *  - debt: MockToken mUSD (testnet mock)
 *  - LendingPool deploys its own LiquidationAuction
 */
export default buildModule('SurplusModule', (m) => {
  const TSLAB = '0x10d63B1203E5A0719AbbE927C8BFc87135b2F129';
  const VENUS_ORACLE = '0x3cD69251D04A28d887Ac14cbe2E14c52F3D57823';

  const debt = m.contract('MockToken', ['Mock USD', 'mUSD', 18]);
  const oracle = m.contract('VenusPriceSource', [VENUS_ORACLE, TSLAB]);
  const pool = m.contract('LendingPool', [TSLAB, debt, oracle]);

  return { debt, oracle, pool };
});
