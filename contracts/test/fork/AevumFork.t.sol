// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC8004Registry} from "../../src/ERC8004Registry.sol";
import {ProofPassNFT} from "../../src/ProofPassNFT.sol";
import {ProofCrowdVault} from "../../src/ProofCrowdVault.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
    function authorizationState(address, bytes32) external view returns (bool);
}

/// @notice Tests ProofCrowdVault against the REAL tUSD8 contract on a local fork of Aevum testnet (44005).
contract AevumForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    bytes32 constant RECEIVE_WITH_AUTHORIZATION_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    ERC8004Registry registry;
    ProofPassNFT passNft;
    ProofCrowdVault vault;

    address creator = makeAddr("creator");
    address worker = makeAddr("worker");
    address verifier = makeAddr("verifier");
    address customer = makeAddr("customer");

    function test_RealTUSD8_GaslessFunding_MilestoneRelease_And_RevenueShare() public {
        assertEq(block.chainid, 44005, "Run with --fork-url https://rpc-test.qday.info");

        registry = new ERC8004Registry();
        passNft = new ProofPassNFT();
        vault = new ProofCrowdVault(TUSD8, registry, passNft);
        passNft.setVault(address(vault));
        registry.setAuthorizedVault(address(vault), true);

        vm.prank(worker);
        registry.registerPassport("fork_worker", ERC8004Registry.EntityType.Human, worker, "https://example.com/w.json");
        vm.prank(verifier);
        registry.registerPassport(
            "fork_verifier", ERC8004Registry.EntityType.Verifier, verifier, "https://example.com/v.json"
        );

        bytes32 seed = keccak256("fork-pq-seed");
        uint256 cid = _createForkCampaign(keccak256(abi.encodePacked(seed)));

        (address backer, uint256 backerKey) = makeAddrAndKey("backer");
        deal(address(TUSD8), backer, 20e6);
        uint256 passId = _fundGaslessOnFork(cid, backer, backerKey, 10e6);
        assertEq(passNft.ownerOf(passId), backer);

        bytes32 dHash = keccak256("deliverable-fork");
        vm.prank(creator);
        vault.submitDeliverable(cid, 0, dHash, "https://github.com/stableon/fork");
        vm.prank(verifier);
        vault.attestMilestone(cid, 0, dHash, keccak256("evidence"), seed, "Verified on fork");
        vm.warp(block.timestamp + 11);
        vault.finalizeMilestone(cid, 0);
        assertEq(TUSD8.balanceOf(worker), 10e6);

        deal(address(TUSD8), customer, 8e6);
        vm.startPrank(customer);
        TUSD8.approve(address(vault), 8e6);
        vault.payForService(cid, keccak256("fork-order-1"), 8e6);
        vm.stopPrank();

        assertEq(TUSD8.balanceOf(creator), 6e6);
        assertEq(vault.pendingRoyalties(passId), 2e6);
        vm.prank(backer);
        vault.claimRoyalties(passId);
        assertEq(TUSD8.balanceOf(backer), 12e6);
    }

    function _createForkCampaign(bytes32 pqRoot) internal returns (uint256) {
        ProofCrowdVault.CampaignParams memory params = ProofCrowdVault.CampaignParams({
            title: "Aevum Fork Campaign",
            verifier: verifier,
            goalAmount: 10e6,
            royaltyBps: 2500,
            fundingDeadline: uint64(block.timestamp + 1 days),
            challengeWindow: 10,
            minMilestoneCooldown: 10,
            metadataHash: keccak256("fork-meta"),
            pqHashChainCommitment: pqRoot
        });
        ProofCrowdVault.ContributorSplitInput[] memory splits = new ProofCrowdVault.ContributorSplitInput[](1);
        splits[0] = ProofCrowdVault.ContributorSplitInput({
            wallet: worker,
            handle: "fork_worker",
            shareBps: 10000,
            vestingDuration: 0
        });
        ProofCrowdVault.MilestoneInput[] memory ms = new ProofCrowdVault.MilestoneInput[](1);
        ms[0] = ProofCrowdVault.MilestoneInput({
            allocationBps: 10000,
            deadline: uint64(block.timestamp + 2 days),
            specHash: keccak256("spec"),
            payrollMerkleRoot: keccak256("root"),
            splits: splits
        });
        vm.prank(creator);
        return vault.createCampaign(params, ms);
    }

    function _fundGaslessOnFork(uint256 cid, address backer, uint256 backerKey, uint256 amount)
        internal
        returns (uint256 passId)
    {
        bytes32 salt = keccak256("fork-salt");
        bytes32 nonce = vault.authorizationNonce(cid, backer, salt);
        uint256 validBefore = block.timestamp + 1 hours;
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                TUSD8.DOMAIN_SEPARATOR(),
                keccak256(
                    abi.encode(RECEIVE_WITH_AUTHORIZATION_TYPEHASH, backer, address(vault), amount, 0, validBefore, nonce)
                )
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(backerKey, digest);
        vm.prank(makeAddr("relayer"));
        passId = vault.fundCampaignWithAuthorization(cid, backer, amount, 0, validBefore, salt, v, r, s);
        assertTrue(TUSD8.authorizationState(backer, nonce));
    }
}
