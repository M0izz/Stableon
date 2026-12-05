// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC8004Registry} from "../src/ERC8004Registry.sol";
import {ProofPassNFT} from "../src/ProofPassNFT.sol";
import {ProofCrowdVault} from "../src/ProofCrowdVault.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

contract ProofCrowdTest is Test {
    MockUSD8 usd;
    ERC8004Registry registry;
    ProofPassNFT passNft;
    ProofCrowdVault vault;

    address creator = makeAddr("creator");
    address devHuman = makeAddr("devHuman");
    address devAgent = makeAddr("devAgent");
    address verifier = makeAddr("verifier");
    address attacker = makeAddr("attacker");
    address backer1 = makeAddr("backer1");
    uint256 backer2Pk = 0xB2;
    address backer2 = vm.addr(backer2Pk);
    address charlie = makeAddr("charlie");
    address customer = makeAddr("customer");

    bytes32 seed = keccak256("super-secret-pq-seed");
    bytes32 h1;
    bytes32 h2;

    function setUp() public {
        usd = new MockUSD8();
        registry = new ERC8004Registry();
        passNft = new ProofPassNFT();
        vault = new ProofCrowdVault(IERC20(address(usd)), registry, passNft);

        passNft.setVault(address(vault));
        registry.setAuthorizedVault(address(vault), true);

        // Register ERC-8004 Passports
        vm.prank(devHuman);
        registry.registerPassport("Alice_Dev", ERC8004Registry.EntityType.Human, devHuman, "https://a2a.dev/alice.json");

        vm.prank(devAgent);
        registry.registerPassport("AuditBot_9", ERC8004Registry.EntityType.AiAgent, devAgent, "https://a2a.dev/auditbot.json");

        vm.prank(verifier);
        registry.registerPassport("Sentinel_Verifier", ERC8004Registry.EntityType.Verifier, verifier, "https://a2a.dev/sentinel.json");

        // Mint test tUSD8
        usd.mint(backer1, 10_000e6);
        usd.mint(backer2, 10_000e6);
        usd.mint(customer, 10_000e6);

        // Build 2-step Post-Quantum Hash Chain: seed -> h1 -> h2 (root)
        h1 = keccak256(abi.encodePacked(seed));
        h2 = keccak256(abi.encodePacked(h1));
    }

    function _createStandardCampaign() internal returns (uint256 campaignId) {
        ProofCrowdVault.CampaignParams memory params = ProofCrowdVault.CampaignParams({
            title: "Open Agent SDK",
            verifier: verifier,
            goalAmount: 1_000e6,
            royaltyBps: 2000, // 20% post-launch revenue share
            fundingDeadline: uint64(block.timestamp + 7 days),
            challengeWindow: 60,
            minMilestoneCooldown: 120,
            metadataHash: keccak256("campaign-metadata-ipfs"),
            pqHashChainCommitment: h2
        });

        ProofCrowdVault.ContributorSplitInput[] memory m0Splits = new ProofCrowdVault.ContributorSplitInput[](2);
        m0Splits[0] = ProofCrowdVault.ContributorSplitInput({
            wallet: devHuman,
            handle: "alice_dev",
            shareBps: 6000,
            vestingDuration: 0
        });
        m0Splits[1] = ProofCrowdVault.ContributorSplitInput({
            wallet: devAgent,
            handle: "auditbot_9",
            shareBps: 4000,
            vestingDuration: 1000
        });

        ProofCrowdVault.ContributorSplitInput[] memory m1Splits = new ProofCrowdVault.ContributorSplitInput[](1);
        m1Splits[0] = ProofCrowdVault.ContributorSplitInput({
            wallet: devHuman,
            handle: "alice_dev",
            shareBps: 10000,
            vestingDuration: 0
        });

        // Build Merkle root for Milestone 0 confidential line-item payroll audit
        bytes32 leaf0 = keccak256(bytes.concat(keccak256(abi.encode(devHuman, "Lead Solidity", 6000, bytes32("salt0")))));
        bytes32 leaf1 = keccak256(bytes.concat(keccak256(abi.encode(devAgent, "AI Security Agent", 4000, bytes32("salt1")))));
        bytes32 m0Root = leaf0 <= leaf1 ? keccak256(abi.encodePacked(leaf0, leaf1)) : keccak256(abi.encodePacked(leaf1, leaf0));

        ProofCrowdVault.MilestoneInput[] memory milestones = new ProofCrowdVault.MilestoneInput[](2);
        milestones[0] = ProofCrowdVault.MilestoneInput({
            allocationBps: 4000,
            deadline: uint64(block.timestamp + 14 days),
            specHash: keccak256("milestone-0-spec"),
            payrollMerkleRoot: m0Root,
            splits: m0Splits
        });
        milestones[1] = ProofCrowdVault.MilestoneInput({
            allocationBps: 6000,
            deadline: uint64(block.timestamp + 30 days),
            specHash: keccak256("milestone-1-spec"),
            payrollMerkleRoot: keccak256("m1-root"),
            splits: m1Splits
        });

        vm.prank(creator);
        campaignId = vault.createCampaign(params, milestones);
    }

    function test_ConfirmationOfPayeeBlocksSpoofingAndPoisoning() public {
        // Homoglyph spoofing: Cyrillic 'а' instead of ASCII 'a'
        (bool ok1,,,,, string memory r1) = registry.verifyPayee(devHuman, unicode"аlice_dev");
        assertFalse(ok1);
        assertEq(r1, "Invalid or spoofed characters in handle");

        // Address poisoning: genuine handle paired with attacker wallet
        (bool ok2,, , address regWallet,, string memory r2) = registry.verifyPayee(attacker, "alice_dev");
        assertFalse(ok2);
        assertEq(regWallet, devHuman);
        assertEq(r2, "Address poisoning: wallet does not match handle");

        // Genuine handle (case-insensitive normalized) passes
        (bool ok3, uint256 tid, uint256 rep,,,) = registry.verifyPayee(devHuman, "ALICE_DEV");
        assertTrue(ok3);
        assertEq(tid, 1);
        assertEq(rep, 5000);

        // Creating campaign with poisoned contributor reverts
        ProofCrowdVault.CampaignParams memory params = ProofCrowdVault.CampaignParams({
            title: "Bad Campaign",
            verifier: verifier,
            goalAmount: 100e6,
            royaltyBps: 1000,
            fundingDeadline: uint64(block.timestamp + 1 days),
            challengeWindow: 60,
            minMilestoneCooldown: 60,
            metadataHash: keccak256("meta"),
            pqHashChainCommitment: h2
        });

        ProofCrowdVault.ContributorSplitInput[] memory splits = new ProofCrowdVault.ContributorSplitInput[](1);
        splits[0] = ProofCrowdVault.ContributorSplitInput({
            wallet: attacker,
            handle: "alice_dev",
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
        vm.expectRevert(
            abi.encodeWithSelector(
                ProofCrowdVault.ConfirmationOfPayeeFailed.selector,
                attacker,
                "Address poisoning: wallet does not match handle"
            )
        );
        vault.createCampaign(params, ms);
    }

    function test_FullLifecycle_StandardAndGasless_PqGate_Vesting_RevenueShare() public {
        uint256 cid = _createStandardCampaign();

        // Backer 1 funds 600 tUSD8 via standard approve + fundCampaign
        vm.startPrank(backer1);
        usd.approve(address(vault), 600e6);
        uint256 pass1 = vault.fundCampaign(cid, 600e6);
        vm.stopPrank();
        assertEq(passNft.ownerOf(pass1), backer1);

        // Backer 2 funds 400 tUSD8 gaslessly via EIP-3009 ReceiveWithAuthorization
        uint256 pass2;
        {
            bytes32 salt = keccak256("backer2-gasless");
            bytes32 nonce = vault.authorizationNonce(cid, backer2, salt);
            uint256 validAfter = block.timestamp - 1;
            uint256 validBefore = block.timestamp + 1 hours;
            bytes32 digest = keccak256(
                abi.encodePacked(
                    "\x19\x01",
                    usd.DOMAIN_SEPARATOR(),
                    keccak256(
                        abi.encode(
                            usd.RECEIVE_WITH_AUTHORIZATION_TYPEHASH(),
                            backer2,
                            address(vault),
                            400e6,
                            validAfter,
                            validBefore,
                            nonce
                        )
                    )
                )
            );
            (uint8 v, bytes32 r, bytes32 s) = vm.sign(backer2Pk, digest);
            pass2 = vault.fundCampaignWithAuthorization(
                cid, backer2, 400e6, validAfter, validBefore, salt, v, r, s
            );
        }
        assertEq(passNft.ownerOf(pass2), backer2);
        assertEq(vault.getCampaign(cid).totalFunded, 1_000e6);

        // Creator submits Milestone 0 deliverable
        {
            bytes32 dHash = keccak256("commit-abc123");
            vm.prank(creator);
            vault.submitDeliverable(cid, 0, dHash, "https://github.com/stableon/sdk/releases/v0.1");

            // Wrong PQ preimage fails (blocks compromised agent / prompt injection)
            vm.prank(verifier);
            vm.expectRevert(ProofCrowdVault.InvalidPqPreimage.selector);
            vault.attestMilestone(cid, 0, dHash, keccak256("evidence"), keccak256("wrong-preimage"), "Tests pass");

            // Genuine PQ preimage (h1) succeeds and advances commitment on-chain to h1
            vm.prank(verifier);
            vault.attestMilestone(cid, 0, dHash, keccak256("evidence"), h1, "All 24 unit tests passing");
        }
        assertEq(vault.getCampaign(cid).pqHashChainCommitment, h1);

        // Cannot finalize during challenge window
        vm.expectRevert();
        vault.finalizeMilestone(cid, 0);

        // Advance past challenge window -> finalize Milestone 0 (40% of 1000 = 400 tUSD8)
        vm.warp(block.timestamp + 61);
        vault.finalizeMilestone(cid, 0);

        // Instant split (60% of 400 = 240 tUSD8) arrived immediately in Alice's wallet
        assertEq(usd.balanceOf(devHuman), 240e6);
        // Streaming split (40% of 400 = 160 tUSD8 over 1000s) hasn't been claimed yet
        assertEq(usd.balanceOf(devAgent), 0);

        // Advance 500s -> half (80 tUSD8) vests
        vm.warp(block.timestamp + 500);
        assertEq(vault.vestedClaimable(2), 80e6);
        vm.prank(devAgent);
        vault.claimPayroll(2);
        assertEq(usd.balanceOf(devAgent), 80e6);

        // Verify ERC-8004 Reputation boosted for contributors and verifier
        (, ERC8004Registry.Passport memory aliceP) = registry.getPassportByWallet(devHuman);
        assertEq(aliceP.reputationBps, 5250);

        // Selective-disclosure privacy audit check for Alice's line item
        {
            bytes32 leaf0 = keccak256(bytes.concat(keccak256(abi.encode(devHuman, "Lead Solidity", 6000, bytes32("salt0")))));
            bytes32 leaf1 = keccak256(bytes.concat(keccak256(abi.encode(devAgent, "AI Security Agent", 4000, bytes32("salt1")))));
            bytes32[] memory proof = new bytes32[](1);
            proof[0] = leaf1;
            assertTrue(vault.verifyPayrollLeaf(cid, 0, proof, devHuman, "Lead Solidity", 6000, bytes32("salt0")));
            assertFalse(vault.verifyPayrollLeaf(cid, 0, proof, devHuman, "Lead Solidity", 9000, bytes32("salt0")));
            assertTrue(leaf0 != leaf1);
        }

        // Post-launch customer pays 200 tUSD8 -> 20% (40 tUSD8) goes to ProofPass holders, 160 to creator
        vm.startPrank(customer);
        usd.approve(address(vault), 200e6);
        vault.payForService(cid, keccak256("api-order-1"), 200e6);
        vm.stopPrank();
        assertEq(usd.balanceOf(creator), 160e6);

        // Backer 1 (60% of pool) earned 24 tUSD8, Backer 2 (40%) earned 16 tUSD8
        assertEq(vault.pendingRoyalties(pass1), 24e6);
        assertEq(vault.pendingRoyalties(pass2), 16e6);

        // Backer 1 sells/transfers Digital Ownership NFT to Charlie, then a second 100 tUSD8 sale happens (20 tUSD8 royalty)
        vm.prank(backer1);
        passNft.transferFrom(backer1, charlie, pass1);

        vm.startPrank(customer);
        usd.approve(address(vault), 100e6);
        vault.payForService(cid, keccak256("api-order-2"), 100e6);
        vm.stopPrank();

        // Backer 1 withdraws pre-transfer 24 tUSD8; Charlie claims post-transfer 12 tUSD8 (60% of 20)
        vm.prank(backer1);
        vault.withdrawTransferredRoyalties();
        assertEq(usd.balanceOf(backer1), 10_000e6 - 600e6 + 24e6);

        vm.prank(charlie);
        vault.claimRoyalties(pass1);
        assertEq(usd.balanceOf(charlie), 12e6);
    }

    function test_VelocityCircuitBreaker_And_PqKeyRotation() public {
        uint256 cid = _createStandardCampaign();
        vm.startPrank(backer1);
        usd.approve(address(vault), 1_000e6);
        vault.fundCampaign(cid, 1_000e6);
        vm.stopPrank();

        // Complete Milestone 0
        bytes32 d0 = keccak256("m0");
        vm.prank(creator);
        vault.submitDeliverable(cid, 0, d0, "ipfs://m0");
        vm.prank(verifier);
        vault.attestMilestone(cid, 0, d0, keccak256("ev0"), h1, "ok");
        vm.warp(block.timestamp + 61);
        vault.finalizeMilestone(cid, 0);

        // Try to immediately attest Milestone 1 inside minMilestoneCooldown (120s) -> Velocity Circuit Breaker blocks!
        bytes32 d1 = keccak256("m1");
        vm.prank(creator);
        vault.submitDeliverable(cid, 1, d1, "ipfs://m1");

        vm.prank(verifier);
        vm.expectRevert();
        vault.attestMilestone(cid, 1, d1, keccak256("ev1"), seed, "too fast");

        // Creator rotates PQ hash chain (1-click kill switch revokes old `seed` preimage)
        bytes32 newRoot = keccak256(abi.encodePacked(keccak256("brand-new-seed")));
        vm.prank(creator);
        vault.rotatePqHashChain(cid, newRoot);

        vm.warp(block.timestamp + 121);
        vm.prank(verifier);
        vm.expectRevert(ProofCrowdVault.InvalidPqPreimage.selector);
        vault.attestMilestone(cid, 1, d1, keccak256("ev1"), seed, "old preimage revoked");
    }

    function test_BackerFreezeQuorum_And_RageQuitRefund() public {
        uint256 cid = _createStandardCampaign();

        vm.startPrank(backer1);
        usd.approve(address(vault), 600e6);
        uint256 pass1 = vault.fundCampaign(cid, 600e6);
        vm.stopPrank();

        vm.startPrank(backer2);
        usd.approve(address(vault), 400e6);
        uint256 pass2 = vault.fundCampaign(cid, 400e6);
        vm.stopPrank();

        // Finalize Milestone 0 (400 tUSD8 spent, 600 tUSD8 remains)
        bytes32 d0 = keccak256("m0");
        vm.prank(creator);
        vault.submitDeliverable(cid, 0, d0, "ipfs://m0");
        vm.prank(verifier);
        vault.attestMilestone(cid, 0, d0, keccak256("ev0"), h1, "ok");
        vm.warp(block.timestamp + 61);
        vault.finalizeMilestone(cid, 0);

        // Fast-forward past cooldown and submit fraudulent Milestone 1
        vm.warp(block.timestamp + 121);
        bytes32 d1 = keccak256("m1-fake");
        vm.prank(creator);
        vault.submitDeliverable(cid, 1, d1, "ipfs://fake");
        vm.prank(verifier);
        vault.attestMilestone(cid, 1, d1, keccak256("ev-fake"), seed, "suspicious");

        // Backer 2 (40% weight >= 20% quorum) votes to freeze during challenge window!
        vm.prank(backer2);
        vault.voteFreezeMilestone(pass2, 1);

        assertTrue(vault.getCampaign(cid).circuitBreakerTripped);
        assertTrue(vault.isRageQuitEligible(cid));

        // Both backers rage-quit and recover 100% of remaining 600 tUSD8 pro-rata (360 + 240)
        vm.prank(backer1);
        uint256 ref1 = vault.rageQuit(pass1);
        vm.prank(backer2);
        uint256 ref2 = vault.rageQuit(pass2);

        assertEq(ref1, 360e6);
        assertEq(ref2, 240e6);
        assertEq(usd.balanceOf(backer1), 10_000e6 - 600e6 + 360e6);
        assertEq(usd.balanceOf(backer2), 10_000e6 - 400e6 + 240e6);

        // Once all backers rage-quit (activeStakeAmount == 0), post-launch customer payment sends 100% to creator (no stuck royalty)
        vm.startPrank(customer);
        usd.approve(address(vault), 50e6);
        vault.payForService(cid, keccak256("post-rq-order"), 50e6);
        vm.stopPrank();
        assertEq(usd.balanceOf(creator), 50e6);
    }

    function test_SecurityAudit_SingleSetVault_FundingLock_And_RegistryReentrancy() public {
        // 1. ProofPassNFT.setVault cannot be called a second time
        vm.expectRevert(ProofPassNFT.VaultAlreadySet.selector);
        passNft.setVault(attacker);

        // 2. Reentrant ERC721 receiver cannot hijack ERC8004Registry handle/wallet mappings
        ReentrantPassportAttacker evil = new ReentrantPassportAttacker(registry);
        evil.attack();
        assertEq(registry.walletPassport(address(evil)), 4);
        assertEq(registry.nextTokenId(), 5);

        // 3. Campaign funding locks once Milestone 0 deliverable is submitted
        uint256 cid = _createStandardCampaign();
        vm.startPrank(backer1);
        usd.approve(address(vault), 500e6);
        vault.fundCampaign(cid, 500e6);
        vm.stopPrank();

        vm.prank(creator);
        vault.submitDeliverable(cid, 0, keccak256("m0"), "https://github.com/stableon/m0");

        vm.startPrank(backer2);
        usd.approve(address(vault), 500e6);
        vm.expectRevert(abi.encodeWithSelector(ProofCrowdVault.CampaignLocked.selector, "Milestones already active"));
        vault.fundCampaign(cid, 500e6);
        vm.stopPrank();
    }
}

contract ReentrantPassportAttacker {
    ERC8004Registry immutable registry;
    bool attempted;

    constructor(ERC8004Registry reg) {
        registry = reg;
    }

    function attack() external {
        registry.registerPassport("evil_bot", ERC8004Registry.EntityType.AiAgent, address(this), "https://evil.json");
    }

    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4) {
        if (!attempted) {
            attempted = true;
            // Reentrancy must revert (caught here so outer mint finishes cleanly with only 1 passport)
            try registry.registerPassport("evil_bot", ERC8004Registry.EntityType.AiAgent, address(this), "https://evil.json") {} catch {}
        }
        return this.onERC721Received.selector;
    }
}
