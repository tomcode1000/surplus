import { buildModule } from '@nomicfoundation/hardhat-ignition/modules';

/**
 * Surplus — deploys the testnet market:
 *  - mBNB (collateral mock, 18 decimals)
 *  - mUSD (debt mock, 18 decimals)
 *  - MockOracle, 1 mBNB = 100 mUSD
 *  - LendingPool (deploys its own LiquidationAuction)
 */
export default buildModule('SurplusModule', (m) => {
  const collateral = m.contract('MockToken', ['Mock BNB', 'mBNB', 18]);
  const debt = m.contract('MockToken', ['Mock USD', 'mUSD', 18]);
  const oracle = m.contract('MockOracle', [100n * 10n ** 18n]);
  const pool = m.contract('LendingPool', [collateral, debt, oracle]);

  return { collateral, debt, oracle, pool };
});
