// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title ERC8004Registry
/// @notice Trustless Agent & Builder Identity, Confirmation of Payee (CoP),
///         Reputation, and Deliverable Validation Registry for Stableon ProofCrowd on Aevum.
contract ERC8004Registry is ERC721, Ownable, ReentrancyGuard {
    enum EntityType {
        Human,
        AiAgent,
        Verifier
    }

    struct Passport {
        string handle;
        EntityType entityType;
        address payoutWallet;
        string agentCardURI;
        uint256 reputationBps;
        uint64 positiveOutcomes;
        uint64 negativeOutcomes;
        uint64 registeredAt;
        bool active;
    }

    struct ValidationRecord {
        bytes32 validationId;
        uint256 campaignId;
        uint256 milestoneIndex;
        address verifier;
        bytes32 deliverableHash;
        bytes32 evidenceHash;
        bool passed;
        uint64 timestamp;
        string summary;
    }

    uint256 public nextTokenId = 1;
    uint256 public constant INITIAL_REPUTATION_BPS = 5000;
    uint256 public constant MAX_REPUTATION_BPS = 10000;

    mapping(uint256 tokenId => Passport) private _passports;
    mapping(address wallet => uint256 tokenId) public walletPassport;
    mapping(bytes32 handleHash => uint256 tokenId) public handlePassport;
    mapping(address vault => bool allowed) public authorizedVaults;
    mapping(bytes32 validationId => ValidationRecord) private _validations;

    event PassportRegistered(
        uint256 indexed tokenId,
        address indexed owner,
        address indexed payoutWallet,
        string handle,
        EntityType entityType
    );
    event PayoutWalletUpdated(uint256 indexed tokenId, address indexed oldWallet, address indexed newWallet);
    event PassportStatusUpdated(uint256 indexed tokenId, bool active);
    event ReputationRecorded(
        uint256 indexed tokenId, address indexed subject, bool positive, uint256 newReputationBps, bytes32 proofRef
    );
    event ValidationAttested(
        bytes32 indexed validationId,
        uint256 indexed campaignId,
        uint256 indexed milestoneIndex,
        address verifier,
        bytes32 deliverableHash,
        bool passed
    );
    event AuthorizedVaultSet(address indexed vault, bool allowed);

    error InvalidOrSpoofedHandle();
    error HandleAlreadyTaken();
    error WalletAlreadyRegistered();
    error ZeroAddress();
    error NotPassportOwner();
    error NotAuthorizedVault();
    error NotActiveVerifier();
    error PassportNotFound();

    constructor() ERC721("ERC8004 Trustless Agent Passport", "AGENT8004") Ownable(msg.sender) {}

    function setAuthorizedVault(address vault, bool allowed) external onlyOwner {
        if (vault == address(0)) revert ZeroAddress();
        authorizedVaults[vault] = allowed;
        emit AuthorizedVaultSet(vault, allowed);
    }

    /// @notice Register a Human, AI Agent, or Verifier ERC-8004 Identity Passport.
    /// @dev Enforces strict ASCII [a-z0-9_-] normalization to block homoglyph spoofing.
    function registerPassport(
        string calldata handle,
        EntityType entityType,
        address payoutWallet,
        string calldata agentCardURI
    ) external nonReentrant returns (uint256 tokenId) {
        if (payoutWallet == address(0)) revert ZeroAddress();
        (bool ok, string memory normalized) = _tryNormalizeHandle(handle);
        if (!ok) revert InvalidOrSpoofedHandle();

        bytes32 handleHash = keccak256(bytes(normalized));
        if (handlePassport[handleHash] != 0) revert HandleAlreadyTaken();
        if (walletPassport[payoutWallet] != 0) revert WalletAlreadyRegistered();

        tokenId = nextTokenId++;

        _passports[tokenId] = Passport({
            handle: normalized,
            entityType: entityType,
            payoutWallet: payoutWallet,
            agentCardURI: agentCardURI,
            reputationBps: INITIAL_REPUTATION_BPS,
            positiveOutcomes: 0,
            negativeOutcomes: 0,
            registeredAt: uint64(block.timestamp),
            active: true
        });

        walletPassport[payoutWallet] = tokenId;
        handlePassport[handleHash] = tokenId;

        _safeMint(msg.sender, tokenId);

        emit PassportRegistered(tokenId, msg.sender, payoutWallet, normalized, entityType);
    }

    function updatePayoutWallet(uint256 tokenId, address newWallet) external {
        if (ownerOf(tokenId) != msg.sender) revert NotPassportOwner();
        if (newWallet == address(0)) revert ZeroAddress();
        if (walletPassport[newWallet] != 0) revert WalletAlreadyRegistered();

        address oldWallet = _passports[tokenId].payoutWallet;
        delete walletPassport[oldWallet];
        _passports[tokenId].payoutWallet = newWallet;
        walletPassport[newWallet] = tokenId;

        emit PayoutWalletUpdated(tokenId, oldWallet, newWallet);
    }

    function setPassportActive(uint256 tokenId, bool active) external {
        if (ownerOf(tokenId) != msg.sender) revert NotPassportOwner();
        _passports[tokenId].active = active;
        emit PassportStatusUpdated(tokenId, active);
    }

    /// @notice Confirmation of Payee (CoP): verifies that `wallet` genuinely owns `claimedHandle`
    ///         without homoglyph spoofing or address poisoning.
    function verifyPayee(address wallet, string calldata claimedHandle)
        external
        view
        returns (
            bool matched,
            uint256 tokenId,
            uint256 reputationBps,
            address registeredWallet,
            EntityType entityType,
            string memory reason
        )
    {
        if (wallet == address(0)) {
            return (false, 0, 0, address(0), EntityType.Human, "Zero address payee");
        }

        (bool ok, string memory normalized) = _tryNormalizeHandle(claimedHandle);
        if (!ok) {
            return (false, 0, 0, address(0), EntityType.Human, "Invalid or spoofed characters in handle");
        }

        bytes32 handleHash = keccak256(bytes(normalized));
        uint256 byHandle = handlePassport[handleHash];
        uint256 byWallet = walletPassport[wallet];

        if (byHandle == 0) {
            if (byWallet != 0) {
                Passport storage wp = _passports[byWallet];
                return (false, byWallet, wp.reputationBps, wp.payoutWallet, wp.entityType, "Handle mismatch for wallet");
            }
            return (false, 0, 0, address(0), EntityType.Human, "Payee handle not registered in ERC-8004");
        }

        Passport storage hp = _passports[byHandle];
        if (!hp.active) {
            return (false, byHandle, hp.reputationBps, hp.payoutWallet, hp.entityType, "Payee passport deactivated");
        }

        if (hp.payoutWallet != wallet) {
            return (
                false,
                byHandle,
                hp.reputationBps,
                hp.payoutWallet,
                hp.entityType,
                "Address poisoning: wallet does not match handle"
            );
        }

        return (true, byHandle, hp.reputationBps, hp.payoutWallet, hp.entityType, "Confirmation of Payee verified");
    }

    function isActiveVerifier(address verifier) external view returns (bool) {
        uint256 tokenId = walletPassport[verifier];
        if (tokenId == 0) return false;
        Passport storage p = _passports[tokenId];
        return p.active && (p.entityType == EntityType.Verifier || p.entityType == EntityType.AiAgent);
    }

    function submitValidation(
        uint256 campaignId,
        uint256 milestoneIndex,
        bytes32 deliverableHash,
        bytes32 evidenceHash,
        bool passed,
        string calldata summary
    ) external returns (bytes32 validationId) {
        return _storeValidation(msg.sender, campaignId, milestoneIndex, deliverableHash, evidenceHash, passed, summary);
    }

    /// @notice Atomically record a deliverable validation from an authorized vault on behalf of `verifier`.
    function recordValidationByVault(
        address verifier,
        uint256 campaignId,
        uint256 milestoneIndex,
        bytes32 deliverableHash,
        bytes32 evidenceHash,
        bool passed,
        string calldata summary
    ) external returns (bytes32 validationId) {
        if (!authorizedVaults[msg.sender]) revert NotAuthorizedVault();
        return _storeValidation(verifier, campaignId, milestoneIndex, deliverableHash, evidenceHash, passed, summary);
    }

    function _storeValidation(
        address verifier,
        uint256 campaignId,
        uint256 milestoneIndex,
        bytes32 deliverableHash,
        bytes32 evidenceHash,
        bool passed,
        string calldata summary
    ) internal returns (bytes32 validationId) {
        uint256 tokenId = walletPassport[verifier];
        if (tokenId == 0) revert NotActiveVerifier();
        Passport storage p = _passports[tokenId];
        if (!p.active || (p.entityType != EntityType.Verifier && p.entityType != EntityType.AiAgent)) {
            revert NotActiveVerifier();
        }

        validationId = keccak256(
            abi.encodePacked(campaignId, milestoneIndex, verifier, deliverableHash, evidenceHash, block.timestamp)
        );
        _validations[validationId] = ValidationRecord({
            validationId: validationId,
            campaignId: campaignId,
            milestoneIndex: milestoneIndex,
            verifier: verifier,
            deliverableHash: deliverableHash,
            evidenceHash: evidenceHash,
            passed: passed,
            timestamp: uint64(block.timestamp),
            summary: summary
        });

        emit ValidationAttested(validationId, campaignId, milestoneIndex, verifier, deliverableHash, passed);
    }

    /// @notice Record a real payment-backed reputation outcome. Only callable by authorized vaults.
    function recordOutcome(address subject, bool positive, bytes32 proofRef) external {
        if (!authorizedVaults[msg.sender]) revert NotAuthorizedVault();
        uint256 tokenId = walletPassport[subject];
        if (tokenId == 0) return;

        Passport storage p = _passports[tokenId];
        if (positive) {
            p.positiveOutcomes += 1;
            uint256 nextRep = p.reputationBps + 250;
            p.reputationBps = nextRep > MAX_REPUTATION_BPS ? MAX_REPUTATION_BPS : nextRep;
        } else {
            p.negativeOutcomes += 1;
            p.reputationBps = p.reputationBps > 750 ? p.reputationBps - 750 : 0;
        }

        emit ReputationRecorded(tokenId, subject, positive, p.reputationBps, proofRef);
    }

    function getPassport(uint256 tokenId) external view returns (Passport memory) {
        if (_ownerOf(tokenId) == address(0)) revert PassportNotFound();
        return _passports[tokenId];
    }

    function getPassportByWallet(address wallet) external view returns (uint256 tokenId, Passport memory passport) {
        tokenId = walletPassport[wallet];
        if (tokenId != 0) {
            passport = _passports[tokenId];
        }
    }

    function getValidation(bytes32 validationId) external view returns (ValidationRecord memory) {
        return _validations[validationId];
    }

    /// @dev Restricts handles to ASCII [a-z0-9_-] of length 3..32, lowercasing A-Z.
    function _tryNormalizeHandle(string memory raw) internal pure returns (bool ok, string memory normalized) {
        bytes memory src = bytes(raw);
        if (src.length < 3 || src.length > 32) return (false, "");

        bytes memory out = new bytes(src.length);
        for (uint256 i = 0; i < src.length; i++) {
            bytes1 c = src[i];
            if (c >= 0x41 && c <= 0x5A) {
                // A-Z -> a-z
                out[i] = bytes1(uint8(c) + 32);
            } else if ((c >= 0x61 && c <= 0x7A) || (c >= 0x30 && c <= 0x39) || c == 0x2D || c == 0x5F) {
                // a-z, 0-9, '-', '_'
                out[i] = c;
            } else {
                return (false, "");
            }
        }
        return (true, string(out));
    }
}
