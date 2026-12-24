// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint128, eaddress, ebool, externalEuint128} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

interface ILendingPool {
    function settleAuction(address borrower, address winner, uint256 repayAmount, uint256 giveBack) external;

    function cancelAuction(address borrower) external;
}

/// @title LiquidationAuction
/// @notice A sealed-bid liquidation auction. Liquidators bid how much of their liquidation bonus
///         they will give back to the borrower. Bids are encrypted end to end: the contract finds
///         the best bid and the winner with FHE, and only the winner is ever revealed.
contract LiquidationAuction is ZamaMultiChainConfig {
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

    modifier onlyPool() {
        require(msg.sender == pool, "Auction: not pool");
        _;
    }

    constructor(address pool_) {
        require(pool_ != address(0), "Auction: zero pool");
        pool = pool_;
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
        a.winningBid = uint256(giveBack);
        emit AuctionSettled(id, winner, uint256(giveBack), a.repayAmount);
        ILendingPool(pool).settleAuction(a.borrower, winner, a.repayAmount, uint256(giveBack));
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
