// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IPriceSource} from "../IPriceSource.sol";

/// @title MockOracle
/// @notice TEST ONLY — a price the owner can move. Stands in for a real price feed in local tests.
///         `price()` is the value of one collateral token in debt-token units, scaled by 1e18.
contract MockOracle is IPriceSource {
    address public immutable owner;
    uint256 private _price;

    event PriceSet(uint256 price);

    constructor(uint256 price_) {
        owner = msg.sender;
        _price = price_;
        emit PriceSet(price_);
    }

    /// @notice Move the price (tests use this to trigger a liquidation).
    function setPrice(uint256 price_) external {
        require(msg.sender == owner, "MockOracle: not owner");
        require(price_ > 0, "MockOracle: zero price");
        _price = price_;
        emit PriceSet(price_);
    }

    /// @inheritdoc IPriceSource
    function price() external view override returns (uint256) {
        return _price;
    }
}
