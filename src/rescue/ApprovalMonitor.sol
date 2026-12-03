// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { AbstractReactive } from "@reactive/src/base/AbstractReactive.sol";

/// @notice Records unlimited and over-limit ERC-20 approvals on Reactive.
contract ApprovalMonitor is AbstractReactive {
    error InvalidConfiguration();

    enum AlertReason {
        AboveLimit,
        Unlimited
    }

    uint256 public constant APPROVAL_TOPIC = uint256(keccak256("Approval(address,address,uint256)"));

    uint256 public immutable ORIGIN_CHAIN_ID;
    address public immutable TOKEN;
    address public immutable PROTECTED;
    uint256 public immutable APPROVAL_LIMIT;

    uint256 public remaining;
    mapping(bytes32 => bool) private alerted;

    event ApprovalAlert(
        uint256 indexed originTxHash, address indexed spender, uint256 logIndex, uint256 amount, AlertReason reason
    );

    constructor(
        uint256 originChainId_,
        address token_,
        address protected_,
        uint256 approvalLimit_,
        uint256 alertLimit_
    ) payable {
        if (token_ == address(0) || protected_ == address(0) || alertLimit_ == 0) {
            revert InvalidConfiguration();
        }
        ORIGIN_CHAIN_ID = originChainId_;
        TOKEN = token_;
        PROTECTED = protected_;
        APPROVAL_LIMIT = approvalLimit_;
        remaining = alertLimit_;

        SYSTEM.subscribe(
            originChainId_, token_, APPROVAL_TOPIC, uint256(uint160(protected_)), REACTIVE_IGNORE, REACTIVE_IGNORE
        );
    }

    function react(LogRecord calldata log_) external onlySystem {
        if (remaining == 0 || log_.opCode != 3 || log_.topic0 != APPROVAL_TOPIC) return;
        if (log_.chainId != ORIGIN_CHAIN_ID || log_.contractAddress != TOKEN) return;
        if (log_.topic1 != uint256(uint160(PROTECTED)) || log_.data.length != 32) return;

        address spender = address(uint160(log_.topic2));
        uint256 amount = abi.decode(log_.data, (uint256));
        bool unlimited = amount == type(uint256).max;
        if (spender == address(0) || (!unlimited && amount <= APPROVAL_LIMIT)) return;

        bytes32 key = keccak256(abi.encode(log_.txHash, log_.logIndex));
        if (alerted[key]) return;
        alerted[key] = true;

        remaining -= 1;
        if (remaining == 0) {
            SYSTEM.unsubscribe(
                ORIGIN_CHAIN_ID, TOKEN, APPROVAL_TOPIC, uint256(uint160(PROTECTED)), REACTIVE_IGNORE, REACTIVE_IGNORE
            );
        }
        AlertReason reason = unlimited ? AlertReason.Unlimited : AlertReason.AboveLimit;
        emit ApprovalAlert(log_.txHash, spender, log_.logIndex, amount, reason);
    }
}
