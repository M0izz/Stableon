// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";
import {ERC8004Registry} from "./ERC8004Registry.sol";
import {ProofPassNFT, IProofCrowdVaultHooks} from "./ProofPassNFT.sol";

/// @notice EIP-3009 signed transfers implemented by tUSD8 on Aevum.
interface IERC3009Token {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title ProofCrowdVault
/// @notice Zero-custody milestone crowdfunding, autonomous contributor payroll/vesting,
///         Post-Quantum hash-chain release gates, Confirmation of Payee, velocity circuit breakers,
///         and ProofPass Digital Ownership revenue sharing on QDay Aevum.
contract ProofCrowdVault is ReentrancyGuard, IProofCrowdVaultHooks {
    using SafeERC20 for IERC20;

    enum MilestoneStatus {
        Pending,
        Submitted,
        AttestedInChallenge,
        Finalized,
        Frozen
    }

    struct ContributorSplitInput {
        address wallet;
        string handle;
        uint16 shareBps;
        uint64 vestingDuration;
    }

    struct MilestoneInput {
        uint16 allocationBps;
        uint64 deadline;
        bytes32 specHash;
        bytes32 payrollMerkleRoot;
        ContributorSplitInput[] splits;
    }

    struct CampaignParams {
        string title;
        address verifier;
        uint256 goalAmount;
        uint16 royaltyBps;
        uint64 fundingDeadline;
        uint64 challengeWindow;
        uint64 minMilestoneCooldown;
        bytes32 metadataHash;
        bytes32 pqHashChainCommitment;
    }

    struct Campaign {
        uint256 id;
        string title;
        address creator;
        address verifier;
        uint256 goalAmount;
        uint256 totalFunded;
        uint256 activeStakeAmount;
        uint256 totalReleased;
        uint256 totalRefunded;
        uint16 royaltyBps;
        uint64 fundingDeadline;
        uint64 challengeWindow;
        uint64 minMilestoneCooldown;
        uint64 lastReleaseAt;
        uint256 nextMilestoneIndex;
        uint256 milestoneCount;
        bytes32 metadataHash;
        bytes32 pqHashChainCommitment;
        uint256 accRevenuePerShare;
        uint256 totalRevenueCollected;
        bool cancelled;
        bool circuitBreakerTripped;
    }

    struct Milestone {
        uint16 allocationBps;
        uint64 deadline;
        bytes32 specHash;
        bytes32 payrollMerkleRoot;
        bytes32 deliverableHash;
        string proofURI;
        bytes32 validationId;
        uint64 attestedAt;
        uint64 unlocksAt;
        MilestoneStatus status;
        uint256 disputeVotesAmount;
    }

    struct PassPosition {
        uint256 campaignId;
        uint256 amount;
        uint256 rewardDebt;
        bool refunded;
    }

    struct PayrollStream {
        uint256 campaignId;
        uint256 milestoneIndex;
        address recipient;
        uint256 totalAmount;
        uint256 claimedAmount;
        uint64 startTime;
        uint64 duration;
    }

    uint256 public constant BPS_DENOMINATOR = 10000;
    uint256 public constant MAX_ROYALTY_BPS = 5000;
    uint256 public constant FREEZE_QUORUM_BPS = 2000; // 20% of funded capital
    uint256 public constant ACC_PRECISION = 1e18;
    uint64 public constant MAX_WINDOW_SECONDS = 30 days;

    IERC20 public immutable token;
    ERC8004Registry public immutable registry;
    ProofPassNFT public immutable passNft;

    uint256 public nextCampaignId = 1;
    uint256 public nextPassId = 1;
    uint256 public nextStreamId = 1;

    mapping(uint256 campaignId => Campaign) private _campaigns;
    mapping(uint256 campaignId => mapping(uint256 index => Milestone)) private _milestones;
    mapping(uint256 campaignId => mapping(uint256 index => ContributorSplitInput[])) private _splits;
    mapping(uint256 passId => PassPosition) private _passes;
    mapping(uint256 streamId => PayrollStream) private _streams;
    mapping(address user => uint256 amount) public claimableTransferredRoyalties;
    mapping(uint256 campaignId => mapping(uint256 milestoneIndex => mapping(uint256 passId => bool)))
        public hasVotedFreeze;
    mapping(bytes32 serviceOrderKey => bool) public serviceOrderPaid;

    event CampaignCreated(
        uint256 indexed campaignId,
        address indexed creator,
        address indexed verifier,
        uint256 goalAmount,
        uint16 royaltyBps,
        bytes32 pqHashChainCommitment
    );
    event CampaignFunded(
        uint256 indexed campaignId, uint256 indexed passId, address indexed backer, uint256 amount, bool gasless
    );
    event DeliverableSubmitted(
        uint256 indexed campaignId, uint256 indexed milestoneIndex, bytes32 deliverableHash, string proofURI
    );
    event MilestoneAttested(
        uint256 indexed campaignId,
        uint256 indexed milestoneIndex,
        bytes32 validationId,
        bytes32 newPqCommitment,
        uint64 unlocksAt
    );
    event MilestoneFreezeVoted(
        uint256 indexed campaignId, uint256 indexed milestoneIndex, uint256 indexed passId, uint256 totalDisputeWeight
    );
    event MilestoneFrozen(uint256 indexed campaignId, uint256 indexed milestoneIndex);
    event MilestoneFinalized(
        uint256 indexed campaignId, uint256 indexed milestoneIndex, uint256 trancheAmount
    );
    event PayrollStreamCreated(
        uint256 indexed streamId,
        uint256 indexed campaignId,
        uint256 indexed milestoneIndex,
        address recipient,
        uint256 totalAmount,
        uint64 duration
    );
    event PayrollClaimed(uint256 indexed streamId, address indexed recipient, uint256 amount);
    event ServiceRevenuePaid(
        uint256 indexed campaignId, bytes32 indexed orderId, address indexed payer, uint256 totalAmount, uint256 royaltyAmount
    );
    event RoyaltiesClaimed(uint256 indexed passId, address indexed owner, uint256 amount);
    event TransferredRoyaltiesWithdrawn(address indexed user, uint256 amount);
    event RageQuitExecuted(uint256 indexed campaignId, uint256 indexed passId, address indexed backer, uint256 refundAmount);
    event PqCommitmentRotated(uint256 indexed campaignId, bytes32 oldCommitment, bytes32 newCommitment);
    event CircuitBreakerTripped(uint256 indexed campaignId, address indexed triggeredBy, string reason);
    event CampaignCancelled(uint256 indexed campaignId);

    error ZeroAddress();
    error ZeroAmount();
    error InvalidCampaign();
    error InvalidMilestone();
    error InvalidConfiguration(string reason);
    error ConfirmationOfPayeeFailed(address wallet, string reason);
    error VerifierNotActive();
    error NotCampaignCreator();
    error NotCampaignVerifier();
    error NotPassOwner();
    error NotStreamRecipient();
    error NotPassNftContract();
    error InvalidPqPreimage();
    error VelocityCooldownActive(uint256 availableAt);
    error ChallengeWindowActive(uint256 unlocksAt);
    error ChallengeWindowClosed();
    error CampaignLocked(string reason);
    error AlreadyVotedFreeze();
    error RageQuitUnavailable();
    error AlreadyRefunded();
    error ServiceOrderAlreadyPaid();
    error FeeOnTransferUnsupported();

    constructor(IERC20 token_, ERC8004Registry registry_, ProofPassNFT passNft_) {
        if (address(token_) == address(0) || address(registry_) == address(0) || address(passNft_) == address(0)) {
            revert ZeroAddress();
        }
        token = token_;
        registry = registry_;
        passNft = passNft_;
    }

    function createCampaign(CampaignParams calldata params, MilestoneInput[] calldata milestones)
        external
        returns (uint256 campaignId)
    {
        if (params.goalAmount == 0) revert ZeroAmount();
        if (params.royaltyBps > MAX_ROYALTY_BPS) revert InvalidConfiguration("Royalty exceeds 50%");
        if (params.fundingDeadline <= block.timestamp) revert InvalidConfiguration("Funding deadline in past");
        if (params.challengeWindow > MAX_WINDOW_SECONDS || params.minMilestoneCooldown > MAX_WINDOW_SECONDS) {
            revert InvalidConfiguration("Window exceeds 30 days");
        }
        if (params.pqHashChainCommitment == bytes32(0)) revert InvalidConfiguration("Empty PQ hash chain");
        if (milestones.length == 0 || milestones.length > 10) revert InvalidConfiguration("1 to 10 milestones required");
        if (!registry.isActiveVerifier(params.verifier)) revert VerifierNotActive();

        campaignId = nextCampaignId++;
        Campaign storage c = _campaigns[campaignId];
        c.id = campaignId;
        c.title = params.title;
        c.creator = msg.sender;
        c.verifier = params.verifier;
        c.goalAmount = params.goalAmount;
        c.royaltyBps = params.royaltyBps;
        c.fundingDeadline = params.fundingDeadline;
        c.challengeWindow = params.challengeWindow;
        c.minMilestoneCooldown = params.minMilestoneCooldown;
        c.milestoneCount = milestones.length;
        c.metadataHash = params.metadataHash;
        c.pqHashChainCommitment = params.pqHashChainCommitment;

        _storeMilestones(campaignId, milestones);

        emit CampaignCreated(
            campaignId,
            msg.sender,
            params.verifier,
            params.goalAmount,
            params.royaltyBps,
            params.pqHashChainCommitment
        );
    }

    function _storeMilestones(uint256 campaignId, MilestoneInput[] calldata milestones) internal {
        uint256 totalAlloc;
        uint64 prevDeadline = uint64(block.timestamp);

        for (uint256 i = 0; i < milestones.length; i++) {
            MilestoneInput calldata mIn = milestones[i];
            if (mIn.allocationBps == 0) revert InvalidConfiguration("Zero milestone allocation");
            if (mIn.deadline <= prevDeadline) revert InvalidConfiguration("Milestone deadlines must increase");
            if (mIn.splits.length == 0 || mIn.splits.length > 10) revert InvalidConfiguration("1 to 10 splits required");

            totalAlloc += mIn.allocationBps;
            prevDeadline = mIn.deadline;

            Milestone storage m = _milestones[campaignId][i];
            m.allocationBps = mIn.allocationBps;
            m.deadline = mIn.deadline;
            m.specHash = mIn.specHash;
            m.payrollMerkleRoot = mIn.payrollMerkleRoot;
            m.status = MilestoneStatus.Pending;

            uint256 splitSum;
            for (uint256 j = 0; j < mIn.splits.length; j++) {
                ContributorSplitInput calldata sIn = mIn.splits[j];
                if (sIn.shareBps == 0) revert InvalidConfiguration("Zero contributor share");
                (bool matched,,,,, string memory copReason) = registry.verifyPayee(sIn.wallet, sIn.handle);
                if (!matched) revert ConfirmationOfPayeeFailed(sIn.wallet, copReason);

                splitSum += sIn.shareBps;
                _splits[campaignId][i].push(sIn);
            }
            if (splitSum != BPS_DENOMINATOR) revert InvalidConfiguration("Contributor splits must sum to 10000 bps");
        }

        if (totalAlloc != BPS_DENOMINATOR) revert InvalidConfiguration("Milestone allocations must sum to 10000 bps");
    }

    function fundCampaign(uint256 campaignId, uint256 amount) external nonReentrant returns (uint256 passId) {
        if (amount == 0) revert ZeroAmount();
        passId = _recordFundingState(campaignId, amount);
        uint256 balBefore = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) - balBefore != amount) revert FeeOnTransferUnsupported();
        passNft.mint(msg.sender, passId);
        emit CampaignFunded(campaignId, passId, msg.sender, amount, false);
    }

    function fundCampaignWithAuthorization(
        uint256 campaignId,
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 salt,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant returns (uint256 passId) {
        if (amount == 0) revert ZeroAmount();
        if (from == address(0)) revert ZeroAddress();
        passId = _recordFundingState(campaignId, amount);
        bytes32 nonce = authorizationNonce(campaignId, from, salt);
        uint256 balBefore = token.balanceOf(address(this));
        IERC3009Token(address(token)).receiveWithAuthorization(
            from, address(this), amount, validAfter, validBefore, nonce, v, r, s
        );
        if (token.balanceOf(address(this)) - balBefore != amount) revert FeeOnTransferUnsupported();
        passNft.mint(from, passId);
        emit CampaignFunded(campaignId, passId, from, amount, true);
    }

    function authorizationNonce(uint256 campaignId, address from, bytes32 salt) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), campaignId, from, salt));
    }

    function _recordFundingState(uint256 campaignId, uint256 amount)
        internal
        returns (uint256 passId)
    {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        if (c.cancelled) revert CampaignLocked("Campaign cancelled");
        if (c.circuitBreakerTripped) revert CampaignLocked("Circuit breaker tripped");
        if (block.timestamp > c.fundingDeadline) revert CampaignLocked("Funding deadline passed");
        if (c.nextMilestoneIndex > 0 || _milestones[campaignId][0].status != MilestoneStatus.Pending) {
            revert CampaignLocked("Milestones already active");
        }

        c.totalFunded += amount;
        c.activeStakeAmount += amount;
        passId = nextPassId++;
        _passes[passId] = PassPosition({
            campaignId: campaignId,
            amount: amount,
            rewardDebt: (amount * c.accRevenuePerShare) / ACC_PRECISION,
            refunded: false
        });
    }

    function submitDeliverable(
        uint256 campaignId,
        uint256 milestoneIndex,
        bytes32 deliverableHash,
        string calldata proofURI
    ) external {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        if (msg.sender != c.creator) revert NotCampaignCreator();
        if (c.cancelled || c.circuitBreakerTripped) revert CampaignLocked("Campaign locked");
        if (milestoneIndex != c.nextMilestoneIndex || milestoneIndex >= c.milestoneCount) revert InvalidMilestone();

        Milestone storage m = _milestones[campaignId][milestoneIndex];
        if (m.status != MilestoneStatus.Pending && m.status != MilestoneStatus.Submitted) revert InvalidMilestone();

        m.deliverableHash = deliverableHash;
        m.proofURI = proofURI;
        m.status = MilestoneStatus.Submitted;

        emit DeliverableSubmitted(campaignId, milestoneIndex, deliverableHash, proofURI);
    }

    /// @notice ERC-8004 Verifier Agent attests deliverable + reveals next Post-Quantum Hash-Chain preimage.
    function attestMilestone(
        uint256 campaignId,
        uint256 milestoneIndex,
        bytes32 deliverableHash,
        bytes32 evidenceHash,
        bytes32 pqPreimage,
        string calldata summary
    ) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        if (msg.sender != c.verifier) revert NotCampaignVerifier();
        if (!registry.isActiveVerifier(msg.sender)) revert VerifierNotActive();
        if (c.cancelled) revert CampaignLocked("Campaign cancelled");
        if (c.circuitBreakerTripped) revert CampaignLocked("Circuit breaker tripped");
        if (milestoneIndex != c.nextMilestoneIndex || milestoneIndex >= c.milestoneCount) revert InvalidMilestone();

        Milestone storage m = _milestones[campaignId][milestoneIndex];
        if (m.status != MilestoneStatus.Submitted || m.deliverableHash != deliverableHash) revert InvalidMilestone();

        // Velocity circuit breaker: block rapid back-to-back milestone drains
        if (c.lastReleaseAt != 0 && block.timestamp < c.lastReleaseAt + c.minMilestoneCooldown) {
            revert VelocityCooldownActive(c.lastReleaseAt + c.minMilestoneCooldown);
        }

        // Post-Quantum Hash-Chain verification: keccak256(pqPreimage) must equal current commitment
        if (keccak256(abi.encodePacked(pqPreimage)) != c.pqHashChainCommitment) {
            revert InvalidPqPreimage();
        }
        c.pqHashChainCommitment = pqPreimage;

        bytes32 validationId = registry.recordValidationByVault(
            msg.sender, campaignId, milestoneIndex, deliverableHash, evidenceHash, true, summary
        );

        m.validationId = validationId;
        m.attestedAt = uint64(block.timestamp);
        m.unlocksAt = uint64(block.timestamp) + c.challengeWindow;
        m.status = MilestoneStatus.AttestedInChallenge;

        emit MilestoneAttested(campaignId, milestoneIndex, validationId, pqPreimage, m.unlocksAt);
    }

    function voteFreezeMilestone(uint256 passId, uint256 milestoneIndex) external nonReentrant {
        if (passNft.ownerOf(passId) != msg.sender) revert NotPassOwner();
        PassPosition storage pos = _passes[passId];
        if (pos.refunded) revert AlreadyRefunded();

        Campaign storage c = _campaigns[pos.campaignId];
        if (milestoneIndex >= c.milestoneCount) revert InvalidMilestone();
        Milestone storage m = _milestones[pos.campaignId][milestoneIndex];
        if (m.status != MilestoneStatus.AttestedInChallenge) revert InvalidMilestone();
        if (block.timestamp >= m.unlocksAt) revert ChallengeWindowClosed();
        if (hasVotedFreeze[pos.campaignId][milestoneIndex][passId]) revert AlreadyVotedFreeze();

        hasVotedFreeze[pos.campaignId][milestoneIndex][passId] = true;
        m.disputeVotesAmount += pos.amount;

        emit MilestoneFreezeVoted(pos.campaignId, milestoneIndex, passId, m.disputeVotesAmount);

        if (c.totalFunded > 0 && (m.disputeVotesAmount * BPS_DENOMINATOR) >= (c.totalFunded * FREEZE_QUORUM_BPS)) {
            m.status = MilestoneStatus.Frozen;
            c.circuitBreakerTripped = true;
            registry.recordOutcome(c.creator, false, m.deliverableHash);
            registry.recordOutcome(c.verifier, false, m.deliverableHash);
            emit MilestoneFrozen(pos.campaignId, milestoneIndex);
            emit CircuitBreakerTripped(pos.campaignId, msg.sender, "Backer dispute quorum reached");
        }
    }

    function finalizeMilestone(uint256 campaignId, uint256 milestoneIndex) external nonReentrant {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        if (c.cancelled) revert CampaignLocked("Campaign cancelled");
        if (c.circuitBreakerTripped) revert CampaignLocked("Circuit breaker tripped");
        if (milestoneIndex != c.nextMilestoneIndex || milestoneIndex >= c.milestoneCount) revert InvalidMilestone();

        Milestone storage m = _milestones[campaignId][milestoneIndex];
        if (m.status != MilestoneStatus.AttestedInChallenge) revert InvalidMilestone();
        if (block.timestamp < m.unlocksAt) revert ChallengeWindowActive(m.unlocksAt);
        if (c.totalFunded == 0) revert ZeroAmount();

        uint256 tranche;
        if (milestoneIndex == c.milestoneCount - 1) {
            tranche = c.totalFunded - c.totalReleased;
        } else {
            tranche = (c.totalFunded * m.allocationBps) / BPS_DENOMINATOR;
        }

        m.status = MilestoneStatus.Finalized;
        c.totalReleased += tranche;
        c.lastReleaseAt = uint64(block.timestamp);
        c.nextMilestoneIndex += 1;

        _distributePayrollSplits(campaignId, milestoneIndex, tranche, m.deliverableHash);
        registry.recordOutcome(c.verifier, true, m.deliverableHash);

        emit MilestoneFinalized(campaignId, milestoneIndex, tranche);
    }

    function _distributePayrollSplits(
        uint256 campaignId,
        uint256 milestoneIndex,
        uint256 tranche,
        bytes32 deliverableHash
    ) internal {
        ContributorSplitInput[] storage splits = _splits[campaignId][milestoneIndex];
        uint256 distributed;

        for (uint256 i = 0; i < splits.length; i++) {
            ContributorSplitInput storage sp = splits[i];
            uint256 share = (i == splits.length - 1) ? (tranche - distributed) : (tranche * sp.shareBps) / BPS_DENOMINATOR;
            distributed += share;

            uint256 streamId = nextStreamId++;
            uint256 claimedImmediately = sp.vestingDuration == 0 ? share : 0;

            _streams[streamId] = PayrollStream({
                campaignId: campaignId,
                milestoneIndex: milestoneIndex,
                recipient: sp.wallet,
                totalAmount: share,
                claimedAmount: claimedImmediately,
                startTime: uint64(block.timestamp),
                duration: sp.vestingDuration
            });

            emit PayrollStreamCreated(streamId, campaignId, milestoneIndex, sp.wallet, share, sp.vestingDuration);

            if (claimedImmediately > 0) {
                token.safeTransfer(sp.wallet, claimedImmediately);
                emit PayrollClaimed(streamId, sp.wallet, claimedImmediately);
            }

            registry.recordOutcome(sp.wallet, true, deliverableHash);
        }
    }

    function claimPayroll(uint256 streamId) external nonReentrant returns (uint256 amount) {
        PayrollStream storage s = _streams[streamId];
        if (s.recipient == address(0)) revert InvalidMilestone();
        if (msg.sender != s.recipient) revert NotStreamRecipient();

        amount = vestedClaimable(streamId);
        if (amount == 0) revert ZeroAmount();

        s.claimedAmount += amount;
        token.safeTransfer(msg.sender, amount);
        emit PayrollClaimed(streamId, msg.sender, amount);
    }

    function vestedClaimable(uint256 streamId) public view returns (uint256) {
        PayrollStream storage s = _streams[streamId];
        if (s.recipient == address(0)) return 0;
        uint256 vested;
        if (s.duration == 0 || block.timestamp >= s.startTime + s.duration) {
            vested = s.totalAmount;
        } else {
            uint256 elapsed = block.timestamp - s.startTime;
            vested = (s.totalAmount * elapsed) / s.duration;
        }
        return vested > s.claimedAmount ? vested - s.claimedAmount : 0;
    }

    /// @notice Post-launch customer payment that streams `royaltyBps` back to ProofPassNFT holders.
    function payForService(uint256 campaignId, bytes32 orderId, uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        (uint256 royalty, address creator) = _processServiceRevenue(campaignId, orderId, msg.sender, amount);
        token.safeTransferFrom(msg.sender, address(this), amount);
        uint256 creatorNet = amount - royalty;
        if (creatorNet > 0) token.safeTransfer(creator, creatorNet);
    }

    function payForServiceWithAuthorization(
        uint256 campaignId,
        bytes32 orderId,
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 salt,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (from == address(0)) revert ZeroAddress();
        (uint256 royalty, address creator) = _processServiceRevenue(campaignId, orderId, from, amount);
        bytes32 nonce = authorizationNonce(campaignId, from, salt);
        IERC3009Token(address(token)).receiveWithAuthorization(
            from, address(this), amount, validAfter, validBefore, nonce, v, r, s
        );
        uint256 creatorNet = amount - royalty;
        if (creatorNet > 0) token.safeTransfer(creator, creatorNet);
    }

    function _processServiceRevenue(uint256 campaignId, bytes32 orderId, address payer, uint256 amount)
        internal
        returns (uint256 royalty, address creator)
    {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        bytes32 key = keccak256(abi.encode(campaignId, orderId));
        if (serviceOrderPaid[key]) revert ServiceOrderAlreadyPaid();
        serviceOrderPaid[key] = true;

        creator = c.creator;
        if (c.activeStakeAmount > 0 && c.royaltyBps > 0) {
            royalty = (amount * c.royaltyBps) / BPS_DENOMINATOR;
            c.accRevenuePerShare += (royalty * ACC_PRECISION) / c.activeStakeAmount;
        }
        c.totalRevenueCollected += amount;
        emit ServiceRevenuePaid(campaignId, orderId, payer, amount, royalty);
    }

    function claimRoyalties(uint256 passId) external nonReentrant returns (uint256 payout) {
        if (passNft.ownerOf(passId) != msg.sender) revert NotPassOwner();
        PassPosition storage pos = _passes[passId];
        Campaign storage c = _campaigns[pos.campaignId];

        uint256 accumulated = (pos.amount * c.accRevenuePerShare) / ACC_PRECISION;
        payout = accumulated > pos.rewardDebt ? accumulated - pos.rewardDebt : 0;
        pos.rewardDebt = accumulated;

        uint256 fromTransfers = claimableTransferredRoyalties[msg.sender];
        if (fromTransfers > 0) {
            claimableTransferredRoyalties[msg.sender] = 0;
            payout += fromTransfers;
        }

        if (payout == 0) revert ZeroAmount();
        token.safeTransfer(msg.sender, payout);
        emit RoyaltiesClaimed(passId, msg.sender, payout);
    }

    function withdrawTransferredRoyalties() external nonReentrant returns (uint256 payout) {
        payout = claimableTransferredRoyalties[msg.sender];
        if (payout == 0) revert ZeroAmount();
        claimableTransferredRoyalties[msg.sender] = 0;
        token.safeTransfer(msg.sender, payout);
        emit TransferredRoyaltiesWithdrawn(msg.sender, payout);
    }

    function onPassTransfer(uint256 passId, address from, address) external override {
        if (msg.sender != address(passNft)) revert NotPassNftContract();
        PassPosition storage pos = _passes[passId];
        if (pos.refunded || pos.campaignId == 0) return;

        Campaign storage c = _campaigns[pos.campaignId];
        uint256 accumulated = (pos.amount * c.accRevenuePerShare) / ACC_PRECISION;
        if (accumulated > pos.rewardDebt) {
            claimableTransferredRoyalties[from] += accumulated - pos.rewardDebt;
        }
        pos.rewardDebt = accumulated;
    }

    /// @notice Backer burns ProofPassNFT and reclaims pro-rata unspent tUSD8 when a campaign fails, freezes, or misses a deadline.
    function rageQuit(uint256 passId) external nonReentrant returns (uint256 refundAmount) {
        if (passNft.ownerOf(passId) != msg.sender) revert NotPassOwner();
        PassPosition storage pos = _passes[passId];
        if (pos.refunded) revert AlreadyRefunded();

        Campaign storage c = _campaigns[pos.campaignId];
        if (!isRageQuitEligible(pos.campaignId)) revert RageQuitUnavailable();

        // Preserve any pending royalties earned prior to burning the NFT
        uint256 accumulated = (pos.amount * c.accRevenuePerShare) / ACC_PRECISION;
        if (accumulated > pos.rewardDebt) {
            claimableTransferredRoyalties[msg.sender] += accumulated - pos.rewardDebt;
        }
        pos.rewardDebt = accumulated;
        pos.refunded = true;

        uint256 unspent = c.totalFunded - c.totalReleased;
        refundAmount = (pos.amount * unspent) / c.totalFunded;
        c.activeStakeAmount -= pos.amount;
        c.totalRefunded += refundAmount;

        passNft.burn(passId);
        if (refundAmount > 0) {
            token.safeTransfer(msg.sender, refundAmount);
        }

        emit RageQuitExecuted(pos.campaignId, passId, msg.sender, refundAmount);
    }

    function isRageQuitEligible(uint256 campaignId) public view returns (bool) {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0 || c.totalFunded == 0) return false;
        if (c.cancelled || c.circuitBreakerTripped) return true;
        if (block.timestamp > c.fundingDeadline && c.totalFunded < c.goalAmount) return true;

        if (c.nextMilestoneIndex < c.milestoneCount) {
            Milestone storage m = _milestones[campaignId][c.nextMilestoneIndex];
            if (m.status == MilestoneStatus.Frozen) return true;
            if (
                block.timestamp > m.deadline && m.status != MilestoneStatus.AttestedInChallenge
                    && m.status != MilestoneStatus.Finalized
            ) {
                return true;
            }
        }
        return false;
    }

    function rotatePqHashChain(uint256 campaignId, bytes32 newCommitment) external {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        if (msg.sender != c.creator) revert NotCampaignCreator();
        if (newCommitment == bytes32(0)) revert InvalidConfiguration("Empty commitment");
        bytes32 old = c.pqHashChainCommitment;
        c.pqHashChainCommitment = newCommitment;
        emit PqCommitmentRotated(campaignId, old, newCommitment);
    }

    function tripCircuitBreaker(uint256 campaignId, string calldata reason) external {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        if (msg.sender != c.creator && msg.sender != c.verifier) revert NotCampaignVerifier();
        c.circuitBreakerTripped = true;
        emit CircuitBreakerTripped(campaignId, msg.sender, reason);
    }

    function cancelCampaign(uint256 campaignId) external {
        Campaign storage c = _campaigns[campaignId];
        if (c.id == 0) revert InvalidCampaign();
        if (msg.sender != c.creator) revert NotCampaignCreator();
        if (c.nextMilestoneIndex >= c.milestoneCount) revert InvalidMilestone();
        c.cancelled = true;
        emit CampaignCancelled(campaignId);
    }

    /// @notice Selective-disclosure audit check: verify a single confidential payroll entry against on-chain Merkle root.
    function verifyPayrollLeaf(
        uint256 campaignId,
        uint256 milestoneIndex,
        bytes32[] calldata proof,
        address wallet,
        string calldata role,
        uint256 shareBps,
        bytes32 salt
    ) external view returns (bool) {
        Milestone storage m = _milestones[campaignId][milestoneIndex];
        bytes32 leaf = keccak256(bytes.concat(keccak256(abi.encode(wallet, role, shareBps, salt))));
        return MerkleProof.verify(proof, m.payrollMerkleRoot, leaf);
    }

    // ---- View Helpers ----

    function getCampaign(uint256 campaignId) external view returns (Campaign memory) {
        return _campaigns[campaignId];
    }

    function getMilestone(uint256 campaignId, uint256 milestoneIndex) external view returns (Milestone memory) {
        return _milestones[campaignId][milestoneIndex];
    }

    function getMilestoneSplits(uint256 campaignId, uint256 milestoneIndex)
        external
        view
        returns (ContributorSplitInput[] memory)
    {
        return _splits[campaignId][milestoneIndex];
    }

    function getPassPosition(uint256 passId) external view returns (PassPosition memory) {
        return _passes[passId];
    }

    function getStream(uint256 streamId) external view returns (PayrollStream memory) {
        return _streams[streamId];
    }

    function pendingRoyalties(uint256 passId) external view returns (uint256) {
        PassPosition storage pos = _passes[passId];
        if (pos.refunded || pos.campaignId == 0) return 0;
        Campaign storage c = _campaigns[pos.campaignId];
        uint256 accumulated = (pos.amount * c.accRevenuePerShare) / ACC_PRECISION;
        return accumulated > pos.rewardDebt ? accumulated - pos.rewardDebt : 0;
    }
}
