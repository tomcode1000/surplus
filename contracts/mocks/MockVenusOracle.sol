// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

/// @title MockVenusOracle
/// @notice TEST ONLY — stands in for Venus's oracle (getPrice(address)) in local tests.
contract MockVenusOracle {
    uint256 public price;

    constructor(uint256 price_) {
        price = price_;
    }

    function setPrice(uint256 price_) external {
        price = price_;
    }

    function getPrice(address) external view returns (uint256) {
        return price;
    }
}
