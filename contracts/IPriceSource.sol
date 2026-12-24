// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @notice A price source for the collateral token.
/// @dev Returns the value of one collateral token in debt-token units, scaled by 1e18.
interface IPriceSource {
    function price() external view returns (uint256);
}
