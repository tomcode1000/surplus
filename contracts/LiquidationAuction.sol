// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, eaddress, ebool, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IConfidentialToken} from "./IConfidentialToken.sol";

interface ILendingPool {
    function settleAuction(
        address borrower,
        address winner,
        uint256 repayAmount,
        uint256 giveBack
    ) external returns (uint256 repaid, uint256 shortfall);

    function cancelAuction(address borrower) external;
}

/// @title LiquidationAuction
/// @notice A sealed-bid liquidation auction. Liquidators bid how much of their liquidation bonus
///         they will give back to the borrower, and the give-back is paid in a confidential
///         stablecoin (Zama's cUSDC, ERC-7984). Every bid stays encrypted, the winning one too:
///         the contract finds the best bid and the winner with FHE, reveals only the winner's
///         address, and pays the borrower an encrypted amount that only the borrower (and the
///         winner) can decrypt.
///         Each bidder locks, with its first bid:
///         - the repay amount in the debt token (public, the same for everyone), so the winner can
///           always repay the debt;
///         - the largest possible give-back in cUSDC (public, the same for everyone), so the winner
///           can always pay the borrower. A bid can never promise more than its bidder escrowed.
contract LiquidationAuction is ZamaMultiChainConfig {
    using SafeERC20 for IERC20;

    struct Auction {
        address borrower;
        uint256 repayAmount; // debt-token units (18 decimals)
        uint256 maxGiveBack; // the bonus, debt-token units (18 decimals)
        uint64 maxGiveBackUnits; // the bonus, give-back token units (6 decimals)
        uint256 deadline;
        bool closed;
        bool settled;
        bool anyBid;
        euint64 bestBid;
        eaddress bestBidder;
        address winner;
        euint64 giveBack; // what the borrower received, encrypted
    }

    /// @notice How long liquidators can bid on an auction.
    uint256 public constant BID_WINDOW = 10 minutes;

    /// @notice Debt token (18 decimals) to give-back token (6 decimals).
    uint256 public constant UNIT_SCALE = 1e12;

    /// @notice The lending pool that opens auctions and receives the settlement.
    address public immutable pool;

    /// @notice The token bidders lock and the winner repays the debt with.
    IERC20 public immutable debtToken;

    /// @notice The confidential stablecoin the give-back is paid in (Zama's cUSDC on BNB testnet).
    IConfidentialToken public immutable giveBackToken;

    /// @notice Debt tokens locked per auction per bidder. The winner's pays the debt at settlement;
    ///         everyone else takes theirs back with `withdrawDeposit` once the auction is over.
    mapping(uint256 => mapping(address => uint256)) public deposits;

    /// @notice Whether a bidder has locked its give-back escrow (and so has bid) in an auction.
    mapping(uint256 => mapping(address => bool)) public hasEscrow;

    /// @dev Encrypted cUSDC escrow per auction per bidder: what actually arrived, minus what was paid.
    mapping(uint256 => mapping(address => euint64)) private _escrow;

    /// @dev Index 0 is reserved so that 0 means "no auction".
    Auction[] private _auctions;

    event AuctionOpened(
        uint256 indexed id,
        address indexed borrower,
        uint256 repayAmount,
        uint256 maxGiveBack,
        uint256 deadline
    );
    event BidSubmitted(uint256 indexed id, address indexed bidder);
    event AuctionClosed(uint256 indexed id, bytes32 bestBidderHandle);
    /// @param giveBackHandle The encrypted amount the borrower received. Only the borrower and the winner can read it.
    event AuctionSettled(uint256 indexed id, address indexed winner, uint256 repayAmount, bytes32 giveBackHandle);
    event AuctionCancelled(uint256 indexed id);
    event DepositLocked(uint256 indexed id, address indexed bidder, uint256 amount, uint64 giveBackEscrow);
    event DepositWithdrawn(uint256 indexed id, address indexed bidder, uint256 amount);
    /// @notice The loan was healthy again (repaid or topped up) at settlement, so nothing was liquidated.
    event LiquidationCalledOff(uint256 indexed id);
    /// @notice Nobody bid, so the caller liquidated at the full bonus, exactly as on a market without auctions.
    event FallbackLiquidated(uint256 indexed id, address indexed liquidator, uint256 repaid);

    modifier onlyPool() {
        require(msg.sender == pool, "Auction: not pool");
        _;
    }

    constructor(address pool_, IERC20 debtToken_, IConfidentialToken giveBackToken_) {
        require(pool_ != address(0), "Auction: zero pool");
        require(address(debtToken_) != address(0), "Auction: zero token");
        require(address(giveBackToken_) != address(0), "Auction: zero give-back token");
        pool = pool_;
        debtToken = debtToken_;
        giveBackToken = giveBackToken_;
        _auctions.push(); // id 0 reserved
    }

    /// @notice Open an auction for a liquidatable loan. Called by the pool.
    function openAuction(
        address borrower,
        uint256 repayAmount,
        uint256 maxGiveBack
    ) external onlyPool returns (uint256 id) {
        require(repayAmount > 0, "Auction: zero repay");
        require(maxGiveBack / UNIT_SCALE <= type(uint64).max, "Auction: bonus too large");
        id = _auctions.length;
        _auctions.push();
        Auction storage a = _auctions[id];
        a.borrower = borrower;
        a.repayAmount = repayAmount;
        a.maxGiveBack = maxGiveBack;
        a.maxGiveBackUnits = uint64(maxGiveBack / UNIT_SCALE);
        a.deadline = block.timestamp + BID_WINDOW;
        emit AuctionOpened(id, borrower, repayAmount, maxGiveBack, a.deadline);
    }

    /// @notice Submit a sealed bid: how much of the bonus the caller gives back to the borrower,
    ///         in cUSDC units (6 decimals). Before the first bid the caller approves the repay amount
    ///         of the debt token and makes this contract an operator of its cUSDC.
    /// @param id The auction.
    /// @param encryptedBid The encrypted give-back amount (cUSDC units).
    /// @param inputProof The FHEVM input proof binding the ciphertext to this caller and contract.
    function submitBid(uint256 id, externalEuint64 encryptedBid, bytes calldata inputProof) external {
        Auction storage a = _auctions[id];
        require(id != 0 && a.borrower != address(0), "Auction: unknown");
        require(!a.closed && !a.settled, "Auction: closed");
        require(block.timestamp < a.deadline, "Auction: bidding ended");

        if (!hasEscrow[id][msg.sender]) {
            // The repay amount: public and the same for every bidder, so it says nothing about the bid.
            // A wallet that cannot repay the debt cannot bid.
            deposits[id][msg.sender] = a.repayAmount;
            debtToken.safeTransferFrom(msg.sender, address(this), a.repayAmount);

            // The give-back escrow: the whole bonus in cUSDC, also the same for every bidder. An
            // encrypted transfer moves 0 when the balance is short, so keep what actually arrived.
            euint64 want = FHE.asEuint64(a.maxGiveBackUnits);
            FHE.allowTransient(want, address(giveBackToken));
            euint64 arrived = giveBackToken.confidentialTransferFrom(msg.sender, address(this), want);
            _escrow[id][msg.sender] = arrived;
            FHE.allowThis(arrived);
            FHE.allow(arrived, msg.sender);
            hasEscrow[id][msg.sender] = true;
            emit DepositLocked(id, msg.sender, a.repayAmount, a.maxGiveBackUnits);
        }

        euint64 bid = FHE.fromExternal(encryptedBid, inputProof);
        // A bid can promise no more than its bidder escrowed, and so no more than the bonus.
        bid = FHE.min(bid, _escrow[id][msg.sender]);
        eaddress bidder = FHE.asEaddress(msg.sender);

        if (!a.anyBid) {
            a.bestBid = bid;
            a.bestBidder = bidder;
            a.anyBid = true;
        } else {
            ebool better = FHE.gt(bid, a.bestBid);
            a.bestBid = FHE.select(better, bid, a.bestBid);
            a.bestBidder = FHE.select(better, bidder, a.bestBidder);
        }
        FHE.allowThis(a.bestBid);
        FHE.allowThis(a.bestBidder);
        emit BidSubmitted(id, msg.sender);
    }

    /// @notice Close bidding and make ONLY the winner's address publicly decryptable.
    ///         The winning give-back stays encrypted.
    function close(uint256 id) external {
        Auction storage a = _auctions[id];
        require(id != 0 && a.borrower != address(0), "Auction: unknown");
        require(!a.closed && !a.settled, "Auction: closed");
        require(a.anyBid, "Auction: no bids");
        require(block.timestamp >= a.deadline, "Auction: bidding open");

        a.closed = true;
        FHE.makePubliclyDecryptable(a.bestBidder);
        emit AuctionClosed(id, eaddress.unwrap(a.bestBidder));
    }

    /// @notice Cancel an auction that ended with no bids, releasing the borrower's loan.
    /// @dev Without this an expired, bidless auction would lock the loan forever.
    function cancelExpired(uint256 id) external {
        Auction storage a = _auctions[id];
        require(id != 0 && a.borrower != address(0), "Auction: unknown");
        require(!a.closed && !a.settled, "Auction: closed");
        require(!a.anyBid, "Auction: has bids");
        require(block.timestamp >= a.deadline, "Auction: bidding open");
        a.settled = true;
        emit AuctionCancelled(id);
        ILendingPool(pool).cancelAuction(a.borrower);
    }

    /// @notice A public-decryption result: the handle(s), the ABI-encoded cleartext and the KMS proof.
    struct PublicProof {
        bytes32[] handles;
        bytes cleartext;
        bytes proof;
    }

    /// @notice Settle with the KMS public-decryption result for the winner's address.
    /// @dev The KMS signatures are verified on-chain with `FHE.checkSignatures`, so a forged winner is
    ///      rejected. The winner repays the debt from its locked deposit and receives the collateral
    ///      for the repayment plus the full bonus; the borrower receives the winning give-back in
    ///      cUSDC from the winner's escrow, as an encrypted amount.
    function settle(uint256 id, PublicProof calldata bidder) external {
        Auction storage a = _auctions[id];
        require(a.closed && !a.settled, "Auction: not closed");
        require(
            bidder.handles.length == 1 && bidder.handles[0] == eaddress.unwrap(a.bestBidder),
            "Auction: wrong bidder handle"
        );
        FHE.checkSignatures(bidder.handles, bidder.cleartext, bidder.proof);
        address winner = abi.decode(bidder.cleartext, (address));
        require(winner != address(0), "Auction: no winner");

        a.settled = true;
        a.winner = winner;
        (uint256 repaid, uint256 shortfall) = _liquidate(id, a, winner);
        if (repaid == 0) {
            emit LiquidationCalledOff(id);
            return;
        }

        // If the price fell so far that the collateral could not cover the repayment plus the bonus,
        // the winner got less than it bid against: the shortfall comes off the give-back first.
        euint64 pay = a.bestBid;
        if (shortfall > 0) {
            uint256 cut = shortfall / UNIT_SCALE;
            uint64 cut64 = cut > a.maxGiveBackUnits ? a.maxGiveBackUnits : uint64(cut);
            ebool covers = FHE.ge(pay, cut64);
            pay = FHE.select(covers, FHE.sub(pay, cut64), FHE.asEuint64(0));
        }

        // Pay the borrower from the winner's escrow. The winning bid was capped at that escrow.
        euint64 rest = FHE.sub(_escrow[id][winner], pay);
        _escrow[id][winner] = rest;
        FHE.allowThis(rest);
        FHE.allow(rest, winner);

        FHE.allowThis(pay);
        FHE.allow(pay, a.borrower);
        FHE.allow(pay, winner);
        FHE.allowTransient(pay, address(giveBackToken));
        giveBackToken.confidentialTransfer(a.borrower, pay);
        a.giveBack = pay;
        emit AuctionSettled(id, winner, repaid, euint64.unwrap(pay));
    }

    /// @notice Nobody bid before the deadline: anyone can liquidate the loan at the full bonus,
    ///         first come first served, exactly as on a market without auctions. So an auction
    ///         is never worse for lenders than today's liquidations.
    function fallbackLiquidate(uint256 id) external {
        Auction storage a = _auctions[id];
        require(id != 0 && a.borrower != address(0), "Auction: unknown");
        require(!a.closed && !a.settled, "Auction: closed");
        require(!a.anyBid, "Auction: has bids");
        require(block.timestamp >= a.deadline, "Auction: bidding open");

        a.settled = true;
        a.winner = msg.sender;
        deposits[id][msg.sender] = a.repayAmount;
        debtToken.safeTransferFrom(msg.sender, address(this), a.repayAmount);
        (uint256 repaid, ) = _liquidate(id, a, msg.sender);
        if (repaid == 0) emit LiquidationCalledOff(id);
        else emit FallbackLiquidated(id, msg.sender, repaid);
    }

    /// @notice Take back what is still locked once the auction is over: the debt-token deposit
    ///         (every bidder but the winner) and the cUSDC escrow (losers in full, the winner what
    ///         was not paid to the borrower).
    function withdrawDeposit(uint256 id) external {
        require(_auctions[id].settled, "Auction: not settled");
        uint256 amount = deposits[id][msg.sender];
        bool escrow = hasEscrow[id][msg.sender];
        require(amount > 0 || escrow, "Auction: no deposit");

        if (amount > 0) {
            deposits[id][msg.sender] = 0;
            debtToken.safeTransfer(msg.sender, amount);
        }
        if (escrow) {
            hasEscrow[id][msg.sender] = false;
            euint64 e = _escrow[id][msg.sender];
            _escrow[id][msg.sender] = FHE.asEuint64(0);
            FHE.allowThis(_escrow[id][msg.sender]);
            FHE.allowTransient(e, address(giveBackToken));
            giveBackToken.confidentialTransfer(msg.sender, e);
        }
        emit DepositWithdrawn(id, msg.sender, amount);
    }

    /// @dev Pays the debt from the liquidator's locked deposit and refunds whatever was not needed.
    ///      The pool gets give-back 0: the liquidator receives the repayment plus the whole bonus in
    ///      collateral, and pays the give-back in cUSDC instead.
    function _liquidate(
        uint256 id,
        Auction storage a,
        address liquidator
    ) private returns (uint256 repaid, uint256 shortfall) {
        uint256 locked = deposits[id][liquidator];
        deposits[id][liquidator] = 0;
        debtToken.forceApprove(pool, locked);
        (repaid, shortfall) = ILendingPool(pool).settleAuction(a.borrower, liquidator, a.repayAmount, 0);
        debtToken.forceApprove(pool, 0);
        if (locked > repaid) debtToken.safeTransfer(liquidator, locked - repaid);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function auctionCount() external view returns (uint256) {
        return _auctions.length - 1;
    }

    /// @notice The handle of a bidder's cUSDC escrow (the bidder can decrypt it).
    function escrowOf(uint256 id, address bidder) external view returns (bytes32) {
        return euint64.unwrap(_escrow[id][bidder]);
    }

    function getAuction(uint256 id)
        external
        view
        returns (
            address borrower,
            uint256 repayAmount,
            uint256 maxGiveBack,
            uint256 deadline,
            bool closed,
            bool settled,
            bool anyBid,
            bytes32 bestBidHandle,
            bytes32 bestBidderHandle,
            address winner,
            bytes32 giveBackHandle
        )
    {
        Auction storage a = _auctions[id];
        return (
            a.borrower,
            a.repayAmount,
            a.maxGiveBack,
            a.deadline,
            a.closed,
            a.settled,
            a.anyBid,
            euint64.unwrap(a.bestBid),
            eaddress.unwrap(a.bestBidder),
            a.winner,
            euint64.unwrap(a.giveBack)
        );
    }
}
