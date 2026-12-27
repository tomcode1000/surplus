// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IPriceSource} from "./IPriceSource.sol";
import {LiquidationAuction} from "./LiquidationAuction.sol";
import {IConfidentialToken} from "./IConfidentialToken.sol";

/// @title LendingPool
/// @notice Surplus's small lending market (TESTNET). Suppliers deposit the debt token and earn
///         simple interest; borrowers post collateral and borrow. When a loan falls below the
///         liquidation threshold, liquidations go through `LiquidationAuction`: liquidators bid
///         blind on how much of the bonus they give back, and the borrower keeps the surplus.
contract LendingPool {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    uint256 public constant WAD = 1e18;
    uint256 public constant YEAR = 365 days;

    IERC20 public immutable collateralToken; // mBNB (18 decimals, mock)
    IERC20 public immutable debtToken; // mUSD (6 decimals, mock)
    IPriceSource public immutable oracle;
    LiquidationAuction public immutable auction;
    address public immutable owner;

    // Risk parameters.
    uint256 public collateralFactorBps = 6_000; // 60% max LTV (Venus TSLAB, VIP-633)
    uint256 public liquidationThresholdBps = 7_000; // 70% liquidation threshold (Venus TSLAB, VIP-633)
    uint256 public liquidationIncentiveBps = 1_000; // 10% bonus on repaid debt
    uint256 public protocolShareBps = 0; // share of the bonus to the protocol (0 in Surplus)
    uint256 public closeFactorBps = 5_000; // 50% of the debt per liquidation
    uint256 public rateBps = 500; // 5% APR simple interest

    // Interest index (WAD). Both supply shares and borrow shares scale with it.
    uint256 public index = WAD;
    uint256 public lastAccrual;

    uint256 public totalSupplyShares;
    mapping(address => uint256) public supplyShares;
    uint256 public totalBorrowShares;
    mapping(address => uint256) public borrowShares;
    mapping(address => uint256) public collateralOf;
    mapping(address => uint256) public activeAuction; // 0 = none

    event Supplied(address indexed user, uint256 amount, uint256 shares);
    event SupplyWithdrawn(address indexed user, uint256 shares, uint256 amount);
    event CollateralDeposited(address indexed user, uint256 amount);
    event CollateralWithdrawn(address indexed user, uint256 amount);
    event Borrowed(address indexed user, uint256 amount, uint256 shares);
    event Repaid(address indexed user, uint256 amount, uint256 shares);
    event AuctionOpened(address indexed user, uint256 indexed auctionId, uint256 repayAmount, uint256 maxGiveBack);
    event Liquidated(
        address indexed borrower,
        address indexed winner,
        uint256 debtRepaid,
        uint256 giveBack,
        uint256 collateralToWinner,
        uint256 collateralToBorrower
    );

    /// @param giveBackToken_ The confidential stablecoin the auction pays borrowers in (Zama's cUSDC).
    constructor(IERC20 collateralToken_, IERC20 debtToken_, IPriceSource oracle_, IConfidentialToken giveBackToken_) {
        require(address(collateralToken_) != address(0), "Pool: zero collateral");
        require(address(debtToken_) != address(0), "Pool: zero debt");
        require(address(oracle_) != address(0), "Pool: zero oracle");
        collateralToken = collateralToken_;
        debtToken = debtToken_;
        oracle = oracle_;
        owner = msg.sender;
        auction = new LiquidationAuction(address(this), debtToken_, giveBackToken_);
        lastAccrual = block.timestamp;
    }

    // ---------------------------------------------------------------------
    // Interest
    // ---------------------------------------------------------------------

    /// @notice Accrue simple interest on all borrows since the last touch.
    function accrue() public {
        uint256 dt = block.timestamp - lastAccrual;
        if (dt == 0) return;
        // Interest is paid by borrowers: with no borrows the index does not move.
        if (totalBorrowShares == 0) {
            lastAccrual = block.timestamp;
            return;
        }
        uint256 factor = (rateBps * WAD * dt) / (YEAR * BPS);
        index = index + (index * factor) / WAD;
        lastAccrual = block.timestamp;
    }

    // ---------------------------------------------------------------------
    // Suppliers (debt token)
    // ---------------------------------------------------------------------

    function depositSupply(uint256 amount) external {
        require(amount > 0, "Pool: zero amount");
        accrue();
        uint256 shares = (amount * WAD) / index;
        supplyShares[msg.sender] += shares;
        totalSupplyShares += shares;
        debtToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Supplied(msg.sender, amount, shares);
    }

    function withdrawSupply(uint256 shares) external {
        require(shares > 0, "Pool: zero shares");
        require(shares <= supplyShares[msg.sender], "Pool: too many shares");
        accrue();
        uint256 amount = (shares * index) / WAD;
        require(debtToken.balanceOf(address(this)) >= amount, "Pool: not enough liquidity");
        supplyShares[msg.sender] -= shares;
        totalSupplyShares -= shares;
        debtToken.safeTransfer(msg.sender, amount);
        emit SupplyWithdrawn(msg.sender, shares, amount);
    }

    // ---------------------------------------------------------------------
    // Borrowers (collateral token)
    // ---------------------------------------------------------------------

    function depositCollateral(uint256 amount) external {
        require(amount > 0, "Pool: zero amount");
        // Allowed during an auction: a borrower who tops up (or repays) back to health is not liquidated.
        collateralOf[msg.sender] += amount;
        collateralToken.safeTransferFrom(msg.sender, address(this), amount);
        emit CollateralDeposited(msg.sender, amount);
    }

    function withdrawCollateral(uint256 amount) external {
        require(amount > 0, "Pool: zero amount");
        require(activeAuction[msg.sender] == 0, "Pool: auction active");
        require(collateralOf[msg.sender] >= amount, "Pool: too much collateral");
        collateralOf[msg.sender] -= amount;
        require(healthFactor(msg.sender) >= WAD, "Pool: health too low");
        collateralToken.safeTransfer(msg.sender, amount);
        emit CollateralWithdrawn(msg.sender, amount);
    }

    function borrow(uint256 amount) external {
        require(amount > 0, "Pool: zero amount");
        require(activeAuction[msg.sender] == 0, "Pool: auction active");
        require(debtToken.balanceOf(address(this)) >= amount, "Pool: not enough liquidity");
        accrue();
        uint256 shares = (amount * WAD) / index;
        borrowShares[msg.sender] += shares;
        totalBorrowShares += shares;
        require(healthFactor(msg.sender) >= WAD, "Pool: health too low");
        debtToken.safeTransfer(msg.sender, amount);
        emit Borrowed(msg.sender, amount, shares);
    }

    function repay(uint256 amount) external {
        require(amount > 0, "Pool: zero amount");
        accrue();
        uint256 shares = (amount * WAD) / index;
        require(shares <= borrowShares[msg.sender], "Pool: repay too much");
        borrowShares[msg.sender] -= shares;
        totalBorrowShares -= shares;
        debtToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Repaid(msg.sender, amount, shares);
    }

    // ---------------------------------------------------------------------
    // Liquidation
    // ---------------------------------------------------------------------

    /// @notice Open a sealed-bid auction for a loan whose health factor is below 1.
    /// @dev Anyone can call this; the auction runs for `LiquidationAuction.BID_WINDOW`.
    function openAuction(address user) external returns (uint256 id) {
        require(activeAuction[user] == 0, "Pool: auction active");
        accrue();
        uint256 debt = debtOf(user);
        require(debt > 0, "Pool: no debt");
        require(healthFactor(user) < WAD, "Pool: healthy");

        uint256 repayAmount = (debt * closeFactorBps) / BPS;
        uint256 price = oracle.price();
        // Never seize more collateral than the borrower has.
        uint256 maxByCollateral = (((collateralOf[user] * price) / WAD) * BPS) / (BPS + liquidationIncentiveBps);
        if (repayAmount > maxByCollateral) repayAmount = maxByCollateral;
        require(repayAmount > 0, "Pool: nothing to liquidate");

        uint256 bonus = (repayAmount * liquidationIncentiveBps) / BPS;
        uint256 maxGiveBack = (bonus * (BPS - protocolShareBps)) / BPS;

        id = auction.openAuction(user, repayAmount, maxGiveBack);
        activeAuction[user] = id;
        emit AuctionOpened(user, id, repayAmount, maxGiveBack);
    }

    /// @notice Settle a liquidation. Called by the auction after the winner is revealed.
    /// @param borrower The borrower being liquidated.
    struct Settlement {
        uint256 shares; // borrower debt shares burned
        uint256 repaid; // debt actually repaid (debt-token units)
        uint256 giveBackActual; // part of the bonus returned to the borrower
        uint256 collateralTotal; // collateral seized from the borrower
        uint256 collateralToBorrower; // the borrower's rebate, in collateral
        uint256 collateralToWinner; // the liquidator's collateral, in collateral
        uint256 protocolCut; // protocol share of the bonus, in collateral
        uint256 winnerOwed; // value the winner is owed: repayment + the bonus it keeps (debt-token units)
    }

    function _computeSettlement(
        address borrower,
        uint256 repayAmount,
        uint256 giveBack
    ) internal view returns (Settlement memory s) {
        s.shares = (repayAmount * WAD) / index;
        if (s.shares > borrowShares[borrower]) s.shares = borrowShares[borrower];
        s.repaid = (s.shares * index) / WAD;
        uint256 bonus = (s.repaid * liquidationIncentiveBps) / BPS;
        uint256 protocolCutValue = (bonus * protocolShareBps) / BPS;
        uint256 maxGiveBack = bonus - protocolCutValue;
        s.giveBackActual = giveBack > maxGiveBack ? maxGiveBack : giveBack;

        uint256 price = oracle.price();
        s.collateralTotal = ((s.repaid + bonus) * WAD) / price;
        s.collateralToBorrower = (s.giveBackActual * WAD) / price;
        s.protocolCut = (protocolCutValue * WAD) / price;
        s.collateralToWinner = s.collateralTotal - s.collateralToBorrower - s.protocolCut;
        s.winnerOwed = s.repaid + bonus - protocolCutValue - s.giveBackActual;

        // The price fell further during the auction and the collateral no longer covers repay + bonus:
        // the liquidator is paid first (repay + the bonus it kept), the borrower gets what is left.
        uint256 available = collateralOf[borrower];
        if (s.collateralTotal > available) {
            s.collateralTotal = available;
            s.protocolCut = 0;
            if (s.collateralToWinner > available) s.collateralToWinner = available;
            s.collateralToBorrower = available - s.collateralToWinner;
            s.giveBackActual = (s.collateralToBorrower * price) / WAD;
        }
    }

    /// @notice Settle a liquidation. Called by the auction after the winner is revealed.
    /// @dev Never reverts on market state, so an auction can always finish:
    ///      - the loan is healthy again (repaid or topped up during the auction) -> nothing is
    ///        liquidated and 0 is returned;
    ///      - the price fell so far that the collateral no longer covers repay + bonus -> the
    ///        liquidator takes what exists and the borrower's rebate shrinks to what is left.
    ///      The debt is paid by the auction (`msg.sender`) from the winner's locked deposit.
    ///      The auction passes give-back 0 and pays the borrower in cUSDC itself, so it needs to know
    ///      how much value the winner did NOT receive when the collateral ran short.
    /// @param borrower The borrower being liquidated.
    /// @param winner The winning liquidator, who receives the collateral.
    /// @param repayAmount The debt the winner repays (at most).
    /// @param giveBack The part of the bonus the winner returns to the borrower.
    /// @return repaid The debt actually repaid (0 if the liquidation was called off).
    /// @return shortfall Value (debt-token units) the winner was owed but did not receive in collateral.
    function settleAuction(
        address borrower,
        address winner,
        uint256 repayAmount,
        uint256 giveBack
    ) external returns (uint256 repaid, uint256 shortfall) {
        require(msg.sender == address(auction), "Pool: only auction");
        require(activeAuction[borrower] != 0, "Pool: no auction");
        activeAuction[borrower] = 0;
        accrue();
        if (borrowShares[borrower] == 0 || healthFactor(borrower) >= WAD) return (0, 0);

        Settlement memory s = _computeSettlement(borrower, repayAmount, giveBack);
        if (s.repaid == 0) return (0, 0);

        borrowShares[borrower] -= s.shares;
        totalBorrowShares -= s.shares;
        collateralOf[borrower] -= s.collateralTotal;
        repaid = s.repaid;
        uint256 delivered = (s.collateralToWinner * oracle.price()) / WAD;
        if (s.winnerOwed > delivered) shortfall = s.winnerOwed - delivered;

        debtToken.safeTransferFrom(msg.sender, address(this), s.repaid);
        collateralToken.safeTransfer(winner, s.collateralToWinner);
        if (s.collateralToBorrower > 0) collateralToken.safeTransfer(borrower, s.collateralToBorrower);
        if (s.protocolCut > 0) collateralToken.safeTransfer(owner, s.protocolCut);

        emit Liquidated(borrower, winner, s.repaid, s.giveBackActual, s.collateralToWinner, s.collateralToBorrower);
    }

    /// @notice Release a borrower's loan when an auction ended with no bids. Called by the auction.
    function cancelAuction(address borrower) external {
        require(msg.sender == address(auction), "Pool: only auction");
        require(activeAuction[borrower] != 0, "Pool: no auction");
        activeAuction[borrower] = 0;
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function debtOf(address user) public view returns (uint256) {
        return (borrowShares[user] * index) / WAD;
    }

    function suppliedOf(address user) public view returns (uint256) {
        return (supplyShares[user] * index) / WAD;
    }

    /// @notice Value of the user's collateral in debt-token units (WAD).
    function collateralValueOf(address user) public view returns (uint256) {
        return (collateralOf[user] * oracle.price()) / WAD;
    }

    /// @notice Health factor, WAD. Below 1e18 = liquidatable. Max when there is no debt.
    function healthFactor(address user) public view returns (uint256) {
        uint256 debt = debtOf(user);
        if (debt == 0) return type(uint256).max;
        return (collateralValueOf(user) * liquidationThresholdBps * WAD) / (BPS * debt);
    }

    /// @notice How much more the user can borrow right now (debt-token units, WAD).
    function maxBorrow(address user) external view returns (uint256) {
        uint256 limit = (collateralValueOf(user) * collateralFactorBps) / BPS;
        uint256 debt = debtOf(user);
        return limit > debt ? limit - debt : 0;
    }
}
