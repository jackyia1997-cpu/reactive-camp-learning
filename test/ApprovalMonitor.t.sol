// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test, Vm } from "forge-std/Test.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { MockSystem } from "./Camp.t.sol";
import { ApprovalMonitor } from "../src/rescue/ApprovalMonitor.sol";
import { PracticeToken } from "../src/rescue/PracticeToken.sol";

contract ApprovalMonitorTest is Test {
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    uint256 constant SEPOLIA = 11155111;
    uint256 constant APPROVAL_LIMIT = 100 ether;

    address protectedWallet = makeAddr("protectedWallet");
    address spender = makeAddr("spender");
    PracticeToken token;
    ApprovalMonitor monitor;

    function setUp() public {
        MockSystem implementation = new MockSystem();
        vm.etch(SYSTEM, address(implementation).code);
        vm.prank(protectedWallet);
        token = new PracticeToken(1_000 ether);
        monitor = new ApprovalMonitor(SEPOLIA, address(token), protectedWallet, APPROVAL_LIMIT, 2);
    }

    function test_sameSpenderSmallApprovalPassesAndAboveLimitAlertsWithoutMovingFunds() public {
        _deliver(_approve(protectedWallet, spender, 10 ether, 1));
        assertEq(monitor.remaining(), 2);

        uint256 amount = APPROVAL_LIMIT + 1;
        IReactive.LogRecord memory log = _approve(protectedWallet, spender, amount, 2);
        vm.expectEmit(true, true, false, true, address(monitor));
        emit ApprovalMonitor.ApprovalAlert(2, spender, 0, amount, ApprovalMonitor.AlertReason.AboveLimit);
        _deliver(log);

        assertEq(monitor.remaining(), 1);
        assertEq(token.balanceOf(protectedWallet), 1_000 ether);
        assertEq(token.balanceOf(spender), 0);
        assertEq(token.allowance(protectedWallet, spender), amount);
        assertEq(MockSystem(payable(SYSTEM)).requestCount(), 0);
    }

    function test_sameSpenderAtLimitPassesButUnlimitedAlerts() public {
        _deliver(_approve(protectedWallet, spender, APPROVAL_LIMIT, 1));
        assertEq(monitor.remaining(), 2);

        uint256 amount = type(uint256).max;
        IReactive.LogRecord memory log = _approve(protectedWallet, spender, amount, 2);
        vm.expectEmit(true, true, false, true, address(monitor));
        emit ApprovalMonitor.ApprovalAlert(2, spender, 0, amount, ApprovalMonitor.AlertReason.Unlimited);
        _deliver(log);
        assertEq(monitor.remaining(), 1);
    }

    function test_ignoresRevocationsAndOtherWallets() public {
        _deliver(_approve(protectedWallet, spender, 0, 1));
        _deliver(_approve(makeAddr("otherWallet"), spender, type(uint256).max, 2));
        assertEq(monitor.remaining(), 2);
    }

    function test_duplicateCountsOnceAndLimitUnsubscribes() public {
        IReactive.LogRecord memory log = _approve(protectedWallet, spender, APPROVAL_LIMIT + 1, 1);
        _deliver(log);
        _deliver(log);
        assertEq(monitor.remaining(), 1);

        _deliver(_approve(protectedWallet, spender, type(uint256).max, 2));
        _deliver(_approve(protectedWallet, spender, type(uint256).max, 3));
        assertEq(monitor.remaining(), 0);
        assertEq(MockSystem(payable(SYSTEM)).unsubscribeCount(), 1);
    }

    function test_onlySystemCanDeliver() public {
        IReactive.LogRecord memory log = _approve(protectedWallet, spender, APPROVAL_LIMIT + 1, 1);
        vm.expectRevert();
        monitor.react(log);
    }

    function _approve(address owner, address spender_, uint256 amount, uint256 txHash)
        internal
        returns (IReactive.LogRecord memory log)
    {
        vm.recordLogs();
        vm.prank(owner);
        token.approve(spender_, amount);
        Vm.Log[] memory entries = vm.getRecordedLogs();
        assertEq(entries.length, 1);
        log.chainId = SEPOLIA;
        log.contractAddress = entries[0].emitter;
        log.topic0 = uint256(entries[0].topics[0]);
        log.topic1 = uint256(entries[0].topics[1]);
        log.topic2 = uint256(entries[0].topics[2]);
        log.data = entries[0].data;
        log.opCode = 3;
        log.txHash = txHash;
    }

    function _deliver(IReactive.LogRecord memory log) internal {
        vm.prank(SYSTEM);
        monitor.react(log);
    }
}
