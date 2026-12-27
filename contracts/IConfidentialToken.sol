// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {euint64} from "@fhevm/solidity/lib/FHE.sol";

/// @notice The part of the ERC-7984 confidential token standard Surplus uses. Zama's cUSDC on BNB
///         Chain testnet (0xbD875FBC6048461f703691793049Da082CeF9e78) implements it.
/// @dev An encrypted transfer never reverts for lack of balance: it moves 0 instead, and returns the
///      encrypted amount that actually moved. Callers must use that return value, never the request.
interface IConfidentialToken {
    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred);

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64 transferred);

    function isOperator(address holder, address spender) external view returns (bool);
}
