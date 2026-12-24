// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IPriceSource} from "./IPriceSource.sol";

interface IVenusOracle {
    function getPrice(address asset) external view returns (uint256);
}

/// @title VenusPriceSource
/// @notice Reads the collateral price from Venus's own oracle (getPrice(asset), 18 decimals USD).
/// @dev TESTNET DEMO AID: Venus's testnet price for TSLAB is fixed by governance ($400), so the
///      owner can apply a "drill" multiplier to simulate a price crash and trigger a liquidation.
///      drillBps = 10_000 means no drill (the real Venus price). Not for production.
contract VenusPriceSource is IPriceSource {
    IVenusOracle public immutable venusOracle;
    address public immutable asset;
    address public immutable owner;
    uint256 public drillBps = 10_000;

    event DrillSet(uint256 drillBps);

    constructor(address venusOracle_, address asset_) {
        require(venusOracle_ != address(0), "PriceSource: zero oracle");
        require(asset_ != address(0), "PriceSource: zero asset");
        venusOracle = IVenusOracle(venusOracle_);
        asset = asset_;
        owner = msg.sender;
    }

    /// @notice DEMO ONLY: scale the Venus price by drillBps / 10_000 to simulate a crash.
    function setDrillBps(uint256 drillBps_) external {
        require(msg.sender == owner, "PriceSource: not owner");
        require(drillBps_ > 0 && drillBps_ <= 10_000, "PriceSource: bad drill");
        drillBps = drillBps_;
        emit DrillSet(drillBps_);
    }

    /// @notice One collateral token in debt-token units (1e18), from Venus's oracle.
    function price() external view returns (uint256) {
        return (venusOracle.getPrice(asset) * drillBps) / 10_000;
    }
}
