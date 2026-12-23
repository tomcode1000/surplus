// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @title MockOracle
/// @notice A price the owner can move. TESTNET MOCK ONLY — stands in for a real price feed.
///         `price` is the value of one collateral token in debt-token units, scaled by 1e18.
contract MockOracle {
    address public immutable owner;
    uint256 public price;

    event PriceSet(uint256 price);

    constructor(uint256 price_) {
        owner = msg.sender;
        price = price_;
        emit PriceSet(price_);
    }

    /// @notice Move the price (the demo uses this to trigger a liquidation).
    function setPrice(uint256 price_) external {
        require(msg.sender == owner, "MockOracle: not owner");
        require(price_ > 0, "MockOracle: zero price");
        price = price_;
        emit PriceSet(price_);
    }
}
