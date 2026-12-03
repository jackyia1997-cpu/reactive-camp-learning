// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { Test } from "forge-std/Test.sol";
import { IReactive } from "@reactive/src/interfaces/IReactive.sol";
import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { ISystemContract } from "@reactive/src/interfaces/ISystemContract.sol";
import { MockSystem, MockProxy } from "./Camp.t.sol";
import { GuardReactive } from "../src/rescue/GuardReactive.sol";
import { RescueGuardian } from "../src/rescue/RescueGuardian.sol";
import { Permit2RescueGuardian } from "../src/rescue/Permit2RescueGuardian.sol";
import { PracticeToken } from "../src/rescue/PracticeToken.sol";

interface IPermit2Config {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

contract ApprovalRescueTest is Test {
    uint256 constant SEPOLIA = 11155111;
    address constant SYSTEM = 0x8888888888888888888888888888888888888888;
    address constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    address wallet = makeAddr("protected");
    address vault = makeAddr("vault");
    address spender = makeAddr("spender");
    address trusted = makeAddr("trusted");

    MockSystem system;
    MockProxy proxy;
    GuardReactive guard;
    RescueGuardian guardian;
    PracticeToken token;

    function setUp() public {
        vm.etch(SYSTEM, address(new MockSystem()).code);
        system = MockSystem(payable(SYSTEM));
        proxy = new MockProxy();
        vm.prank(wallet);
        token = new PracticeToken(1_000 ether);
        guard = new GuardReactive{value: 1 ether}(SEPOLIA, address(token), wallet, vault, SEPOLIA, 300 ether, 1);
        guardian = new RescueGuardian{value: 0.1 ether}(
            IPayable(payable(address(proxy))), address(guard), address(token), wallet, vault, 1_000 ether, 1_000 ether
        );
        guard.setGuardian(address(guardian));
        vm.prank(wallet);
        token.approve(address(guardian), 1_000 ether);
    }

    function _approval(address recipient, uint256 amount, uint256 id) private returns (IReactive.LogRecord memory log_) {
        vm.prank(wallet);
        token.approve(recipient, amount);
        log_.chainId = SEPOLIA;
        log_.contractAddress = address(token);
        log_.topic0 = guard.APPROVAL_TOPIC_0();
        log_.topic1 = uint256(uint160(wallet));
        log_.topic2 = uint256(uint160(recipient));
        log_.data = abi.encode(amount);
        log_.opCode = 3;
        log_.txHash = id;
    }

    function _react(IReactive.LogRecord memory log_) private {
        vm.prank(SYSTEM);
        guard.react(log_);
    }

    function _deliver() private returns (bool ok) {
        ISystemContract.CallbackConfiguration_V_1_0 memory r = system.lastRequest();
        (ok,) = proxy.deliver(r.recipient, address(guard), r.payload);
    }

    function test_autoRescueStartsDisabled() public {
        _react(_approval(spender, type(uint256).max, 1));
        assertEq(system.requestCount(), 0);
        assertEq(token.balanceOf(wallet), 1_000 ether);
    }

    function test_approvalKickstartsRescueWithoutOutflow() public {
        guard.setApprovalRescue(true, 100 ether, trusted);
        _react(_approval(spender, 150 ether, 2));
        assertEq(token.balanceOf(wallet), 1_000 ether);
        assertEq(token.balanceOf(spender), 0);
        assertTrue(_deliver());
        assertEq(token.balanceOf(vault), 1_000 ether);
        assertEq(token.balanceOf(wallet), 0);
        assertEq(guard.remaining(), 0);
        assertEq(system.unsubscribeCount(), 2);
        assertFalse(guard.approvalRescueEnabled());
        assertTrue(_deliver());
        assertEq(guardian.rescueCount(), 1);
    }

    function test_approvalReducedBeforeCallbackSkipsRescue() public {
        guard.setApprovalRescue(true, 100 ether, trusted);
        _react(_approval(spender, 150 ether, 3));
        _approval(spender, 100 ether, 4);
        assertTrue(_deliver());
        assertEq(token.balanceOf(wallet), 1_000 ether);
        assertEq(guardian.rescueCount(), 0);
    }

    function test_trustedSmallAndRevokedApprovalsAreSkipped() public {
        guard.setApprovalRescue(true, 100 ether, trusted);
        _react(_approval(trusted, type(uint256).max, 5));
        _react(_approval(spender, 100 ether, 6));
        _react(_approval(spender, 0, 7));
        assertEq(system.requestCount(), 0);
        guard.setApprovalRescue(false, 100 ether, trusted);
        _react(_approval(spender, 150 ether, 8));
        assertEq(system.requestCount(), 0);
        assertEq(system.unsubscribeCount(), 1);
    }

    function test_zeroThresholdCatchesOneTokenFromUnknownSpender() public {
        guard.setApprovalRescue(true, 0, trusted);
        _react(_approval(spender, 1 ether, 9));
        assertEq(system.requestCount(), 1);
    }

    function test_alertModeAndOwnerPermissionOverrideAutomaticRescue() public {
        vm.expectRevert(GuardReactive.NotOwner.selector);
        vm.prank(spender);
        guard.setApprovalRescue(true, 100 ether, trusted);
        guard.setApprovalRescue(true, 100 ether, trusted);
        guard.setAlertOnly(true);
        _react(_approval(spender, 150 ether, 10));
        assertEq(system.requestCount(), 0);
        assertEq(guard.remaining(), 1);
    }

    function test_approvalRescuesWholeBalanceUsingSepoliaPermit2() public {
        bytes memory runtime = vm.envOr("PERMIT2_RUNTIME", bytes(""));
        vm.skip(runtime.length == 0, "Provide Sepolia Permit2 runtime to verify the integration");
        vm.chainId(SEPOLIA);
        vm.etch(PERMIT2, runtime);
        guardian = new Permit2RescueGuardian{value: 0.1 ether}(
            IPayable(payable(address(proxy))), address(guard), address(token), wallet, vault, 1_000 ether, 1_000 ether
        );
        guard.setGuardian(address(guardian));
        vm.startPrank(wallet);
        token.approve(PERMIT2, 1_000 ether);
        IPermit2Config(PERMIT2).approve(address(token), address(guardian), 1_000 ether, uint48(block.timestamp + 7 days));
        vm.stopPrank();
        guard.setApprovalRescue(true, 100 ether, trusted);
        _react(_approval(spender, 150 ether, 11));
        assertTrue(_deliver());
        assertEq(token.balanceOf(vault), 1_000 ether);
        assertEq(token.balanceOf(spender), 0);
    }

    function test_oneYearPermit2RescuesRestWhenTransferMeetsThreshold() public {
        bytes memory runtime = vm.envOr("PERMIT2_RUNTIME", bytes(""));
        vm.skip(runtime.length == 0, "Provide Sepolia Permit2 runtime to verify the integration");
        vm.chainId(SEPOLIA);
        vm.etch(PERMIT2, runtime);
        vm.prank(wallet);
        token = new PracticeToken(10_000 ether);
        guard = new GuardReactive{value: 1 ether}(SEPOLIA, address(token), wallet, vault, SEPOLIA, 100 ether, 1);
        guardian = new Permit2RescueGuardian{value: 0.1 ether}(
            IPayable(payable(address(proxy))), address(guard), address(token), wallet, vault, 10_000 ether, 10_000 ether
        );
        guard.setGuardian(address(guardian));
        uint48 expires = uint48(block.timestamp + 365 days);
        vm.startPrank(wallet);
        token.approve(PERMIT2, 10_000 ether);
        IPermit2Config(PERMIT2).approve(address(token), address(guardian), 10_000 ether, expires);
        vm.stopPrank();

        vm.warp(expires - 1);
        vm.prank(wallet);
        token.transfer(spender, 100 ether);
        IReactive.LogRecord memory outflow;
        outflow.chainId = SEPOLIA;
        outflow.contractAddress = address(token);
        outflow.topic0 = guard.TRANSFER_TOPIC_0();
        outflow.topic1 = uint256(uint160(wallet));
        outflow.topic2 = uint256(uint160(spender));
        outflow.data = abi.encode(100 ether);
        outflow.opCode = 3;
        outflow.txHash = 12;
        _react(outflow);
        assertTrue(_deliver());
        assertEq(token.balanceOf(vault), 9_900 ether);
        assertEq(token.balanceOf(spender), 100 ether);
        assertEq(token.balanceOf(wallet), 0);
    }
}
