// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC8004Registry} from "../src/ERC8004Registry.sol";
import {ProofPassNFT} from "../src/ProofPassNFT.sol";
import {ProofCrowdVault} from "../src/ProofCrowdVault.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

/// @notice Deploys ERC8004Registry, ProofPassNFT, and ProofCrowdVault.
///         Uses real tUSD8 on Aevum testnet (44005) or local fork (440050),
///         and deploys MockUSD8 on empty local anvil (31337).
contract Deploy is Script {
    address constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 constant ANVIL_CHAIN = 31337;

    function run()
        external
        returns (ERC8004Registry registry, ProofPassNFT passNft, ProofCrowdVault vault, address token)
    {
        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();

        if (AEVUM_TUSD8.code.length > 0) {
            token = AEVUM_TUSD8;
        } else {
            require(block.chainid == ANVIL_CHAIN, "tUSD8 not found on this chain. Check RPC.");
            MockUSD8 mock = new MockUSD8();
            mock.mint(deployer, 10_000e6);
            token = address(mock);
        }

        registry = new ERC8004Registry();
        passNft = new ProofPassNFT();
        vault = new ProofCrowdVault(IERC20(token), registry, passNft);

        passNft.setVault(address(vault));
        registry.setAuthorizedVault(address(vault), true);

        vm.stopBroadcast();

        console.log("chainId        ", block.chainid);
        console.log("token          ", token);
        console.log("ERC8004Registry", address(registry));
        console.log("ProofPassNFT   ", address(passNft));
        console.log("ProofCrowdVault", address(vault));
    }
}
