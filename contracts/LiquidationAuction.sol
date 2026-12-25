// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint128, eaddress, ebool, externalEuint128} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

interface ILendingPool {
    function settleAuction(
        address borrower,
        address winner,
        uint256 repayAmount,
        uint256 giveBack
    ) external returns (uint256 repaid);

    function cancelAuction(address borrower) external;
}

/// @title LiquidationAuction
/// @notice A sealed-bid liquidation auction. Liquidators bid how much of their liquidation bonus
///         they will give back to the borrower. Bids are encrypted end to end: the contract finds
///         the best bid and the winner with FHE, and only the winner is ever revealed.
///         Every bidder locks the auction's repay amount (public, the same for everyone) with its
///         first bid, so a winner can always pay: no one can win and then refuse to settle.
contract LiquidationAuction is ZamaMultiChainConfig {
    using SafeERC20 for IERC20;

    struct Auction {
        address borrower;
        uint256 repayAmount;
        uint256 maxGiveBack;
        uint256 deadline;
        bool closed;
        bool settled;
        bool anyBid;
        euint128 bestBid;
        eaddress bestBidder;
        address winner;
        uint256 winningBid;
    }

    /// @notice How long liquidators can bid on an auction.
    uint256 public constant BID_WINDOW = 10 minutes;

    /// @notice The lending pool that opens auctions and receives the settlement.
    address public immutable pool;

    /// @notice The token bidders lock and the winner repays the debt with.
    IERC20 public immutable debtToken;

    /// @notice Debt tokens locked per auction per bidder. The winner's pays the debt at settlement;
    ///         everyone else takes theirs back with `withdrawDeposit` once the auction is over.
    mapping(uint256 => mapping(address => uint256)) public deposits;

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
    event AuctionClosed(uint256 indexed id, bytes32 bestBidHandle, bytes32 bestBidderHandle);
    event AuctionSettled(uint256 indexed id, address indexed winner, uint256 giveBack, uint256 repayAmount);
    event AuctionCancelled(uint256 indexed id);
    event DepositLocked(uint256 indexed id, address indexed bidder, uint256 amount);
    event DepositWithdrawn(uint256 indexed id, address indexed bidder, uint256 amount);
    /// @notice The loan was healthy again (repaid or topped up) at settlement, so nothing was liquidated.
    event LiquidationCalledOff(uint256 indexed id);
    /// @notice Nobody bid, so the caller liquidated at the full bonus, exactly as on a market without auctions.
    event FallbackLiquidated(uint256 indexed id, address indexed liquidator, uint256 repaid);

    modifier onlyPool() {
        require(msg.sender == pool, "Auction: not pool");
        _;
    }

    constructor(address pool_, IERC20 debtToken_) {
        require(pool_ != address(0), "Auction: zero pool");
        require(address(debtToken_) != address(0), "Auction: zero token");
        pool = pool_;
        debtToken = debtToken_;
        _auctions.push(); // id 0 reserved
    }

    /// @notice Open an auction for a liquidatable loan. Called by the pool.
    function openAuction(
        address borrower,
        uint256 repayAmount,
        uint256 maxGiveBack
    ) external onlyPool returns (uint256 id) {
        require(repayAmount > 0, "Auction: zero repay");
        require(maxGiveBack <= type(uint128).max, "Auction: bonus too large");
        id = _auctions.length;
        _auctions.push();
        Auction storage a = _auctions[id];
        a.borrower = borrower;
        a.repayAmount = repayAmount;
        a.maxGiveBack = maxGiveBack;
        a.deadline = block.timestamp + BID_WINDOW;
        emit AuctionOpened(id, borrower, repayAmount, maxGiveBack, a.deadline);
    }

    /// @notice Submit a sealed bid: how much of the bonus the caller gives back to the borrower.
    /// @param id The auction.
    /// @param encryptedBid The encrypted give-back amount (debt-token units).
    /// @param inputProof The FHEVM input proof binding the ciphertext to this caller and contract.
    function submitBid(uint256 id, externalEuint128 encryptedBid, bytes calldata inputProof) external {
        Auction storage a = _auctions[id];
        require(id != 0 && a.borrower != address(0), "Auction: unknown");
        require(!a.closed && !a.settled, "Auction: closed");
        require(block.timestamp < a.deadline, "Auction: bidding ended");

        // Lock the repay amount with the first bid. The amount is public and the same for every
        // bidder, so it says nothing about the bid. A wallet that cannot pay cannot bid.
        if (deposits[id][msg.sender] == 0) {
            deposits[id][msg.sender] = a.repayAmount;
            debtToken.safeTransferFrom(msg.sender, address(this), a.repayAmount);
            emit DepositLocked(id, msg.sender, a.repayAmount);
        }

        euint128 bid = FHE.fromExternal(encryptedBid, inputProof);
        // A bid cannot give back more than the bonus that exists.
        bid = FHE.min(bid, FHE.asEuint128(uint128(a.maxGiveBack)));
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

    /// @notice Close bidding and make ONLY the winning bid and the winner publicly decryptable.
    function close(uint256 id) external {
        Auction storage a = _auctions[id];
        require(id != 0 && a.borrower != address(0), "Auction: unknown");
        require(!a.closed && !a.settled, "Auction: closed");
        require(a.anyBid, "Auction: no bids");
        require(block.timestamp >= a.deadline, "Auction: bidding open");

        a.closed = true;
        FHE.makePubliclyDecryptable(a.bestBid);
        FHE.makePubliclyDecryptable(a.bestBidder);
        emit AuctionClosed(id, euint128.unwrap(a.bestBid), eaddress.unwrap(a.bestBidder));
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

    /// @notice Settle with the KMS public-decryption results for the winning bid and the winner.
    /// @dev The KMS signatures are verified on-chain with `FHE.checkSignatures`, so a forged
    ///      winner or bid is rejected.
    function settle(uint256 id, PublicProof calldata bid, PublicProof calldata bidder) external {
        Auction storage a = _auctions[id];
        require(a.closed && !a.settled, "Auction: not closed");
        require(bid.handles.length == 1 && bid.handles[0] == euint128.unwrap(a.bestBid), "Auction: wrong bid handle");
        require(
            bidder.handles.length == 1 && bidder.handles[0] == eaddress.unwrap(a.bestBidder),
            "Auction: wrong bidder handle"
        );

        FHE.checkSignatures(bid.handles, bid.cleartext, bid.proof);
        FHE.checkSignatures(bidder.handles, bidder.cleartext, bidder.proof);

        uint128 giveBack = abi.decode(bid.cleartext, (uint128));
        address winner = abi.decode(bidder.cleartext, (address));
        require(giveBack <= a.maxGiveBack, "Auction: bid above bonus");
        require(winner != address(0), "Auction: no winner");

        a.settled = true;
        a.winner = winner;
        uint256 repaid = _liquidate(id, a, winner, uint256(giveBack));
        if (repaid == 0) {
            emit LiquidationCalledOff(id);
        } else {
            a.winningBid = uint256(giveBack);
            emit AuctionSettled(id, winner, uint256(giveBack), repaid);
        }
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
        uint256 repaid = _liquidate(id, a, msg.sender, 0);
        if (repaid == 0) emit LiquidationCalledOff(id);
        else emit FallbackLiquidated(id, msg.sender, repaid);
    }

    /// @notice Take back a locked deposit once the auction is over (every bidder but the winner).
    function withdrawDeposit(uint256 id) external {
        require(_auctions[id].settled, "Auction: not settled");
        uint256 amount = deposits[id][msg.sender];
        require(amount > 0, "Auction: no deposit");
        deposits[id][msg.sender] = 0;
        debtToken.safeTransfer(msg.sender, amount);
        emit DepositWithdrawn(id, msg.sender, amount);
    }

    /// @dev Pays the debt from the liquidator's locked deposit and refunds whatever was not needed.
    function _liquidate(uint256 id, Auction storage a, address liquidator, uint256 giveBack) private returns (uint256 repaid) {
        uint256 locked = deposits[id][liquidator];
        deposits[id][liquidator] = 0;
        debtToken.forceApprove(pool, locked);
        repaid = ILendingPool(pool).settleAuction(a.borrower, liquidator, a.repayAmount, giveBack);
        debtToken.forceApprove(pool, 0);
        if (locked > repaid) debtToken.safeTransfer(liquidator, locked - repaid);
    }

    // ---------------------------------------------------------------------
    // Views
    // ---------------------------------------------------------------------

    function auctionCount() external view returns (uint256) {
        return _auctions.length - 1;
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
            uint256 winningBid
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
            euint128.unwrap(a.bestBid),
            eaddress.unwrap(a.bestBidder),
            a.winner,
            a.winningBid
        );
    }
}
