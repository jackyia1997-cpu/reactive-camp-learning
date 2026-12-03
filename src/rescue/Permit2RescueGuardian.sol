// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

import { IPayable } from "@reactive/src/interfaces/IPayable.sol";
import { RescueGuardian } from "./RescueGuardian.sol";

interface IPermit2AllowanceTransfer {
    function allowance(address owner, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);

    function transferFrom(address from, address to, uint160 amount, address token) external;
}

/// @notice Sepolia's rescue callback using an expiring Permit2 allowance.
contract Permit2RescueGuardian is RescueGuardian {
    error Permit2Unavailable();

    address public constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;

    constructor(
        IPayable proxy_,
        address reactive_,
        address token_,
        address protected_,
        address safe_,
        uint256 maxPerRescue_,
        uint256 maxTotal_
    ) payable RescueGuardian(proxy_, reactive_, token_, protected_, safe_, maxPerRescue_, maxTotal_) {
        if (block.chainid != 11155111 || PERMIT2.code.length == 0) revert Permit2Unavailable();
    }

    function _spendableAllowance() internal view override returns (uint256) {
        (uint160 amount, uint48 expiration,) =
            IPermit2AllowanceTransfer(PERMIT2).allowance(PROTECTED, address(TOKEN), address(this));
        if (block.timestamp > expiration) return 0;

        uint256 tokenAllowance = TOKEN.allowance(PROTECTED, PERMIT2);
        return tokenAllowance < amount ? tokenAllowance : amount;
    }

    function _transferToSafe(uint256 amount) internal override {
        // The effective Permit2 allowance already bounds amount to uint160.
        IPermit2AllowanceTransfer(PERMIT2).transferFrom(PROTECTED, SAFE, uint160(amount), address(TOKEN));
    }
}
