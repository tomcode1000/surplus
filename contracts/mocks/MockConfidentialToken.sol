// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, euint64, ebool} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @notice Local stand-in for Zama's cUSDC (ERC-7984) in tests. It behaves like the real token where
///         Surplus depends on it: operators, encrypted balances, and a transfer that moves 0 instead
///         of reverting when the balance is short.
contract MockConfidentialToken is ZamaMultiChainConfig {
    string public name;
    string public symbol;
    uint8 public constant decimals = 6;

    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators;

    constructor(string memory name_, string memory symbol_) {
        name = name_;
        symbol = symbol_;
    }

    /// @notice Test faucet (the real token is minted by wrapping USDC).
    function mint(address to, uint64 amount) external {
        _balances[to] = FHE.add(_balances[to], FHE.asEuint64(amount));
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to);
    }

    function setOperator(address operator, uint48 until) external {
        _operators[msg.sender][operator] = until;
    }

    function isOperator(address holder, address spender) public view returns (bool) {
        return holder == spender || block.timestamp <= _operators[holder][spender];
    }

    function confidentialBalanceOf(address account) external view returns (euint64) {
        return _balances[account];
    }

    function confidentialTransfer(address to, euint64 amount) external returns (euint64 transferred) {
        require(FHE.isAllowed(amount, msg.sender), "Token: amount not allowed");
        transferred = _transfer(msg.sender, to, amount);
        FHE.allowTransient(transferred, msg.sender);
    }

    function confidentialTransferFrom(address from, address to, euint64 amount) external returns (euint64 transferred) {
        require(isOperator(from, msg.sender), "Token: not operator");
        require(FHE.isAllowed(amount, msg.sender), "Token: amount not allowed");
        transferred = _transfer(from, to, amount);
        FHE.allowTransient(transferred, msg.sender);
    }

    function _transfer(address from, address to, euint64 amount) private returns (euint64 sent) {
        ebool enough = FHE.ge(_balances[from], amount);
        sent = FHE.select(enough, amount, FHE.asEuint64(0));
        _balances[from] = FHE.sub(_balances[from], sent);
        _balances[to] = FHE.add(_balances[to], sent);
        FHE.allowThis(_balances[from]);
        FHE.allow(_balances[from], from);
        FHE.allowThis(_balances[to]);
        FHE.allow(_balances[to], to);
        FHE.allowThis(sent);
        FHE.allow(sent, from);
        FHE.allow(sent, to);
    }
}
