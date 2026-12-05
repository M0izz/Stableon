// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

interface IProofCrowdVaultHooks {
    function onPassTransfer(uint256 tokenId, address from, address to) external;
}

/// @title ProofPassNFT
/// @notice Digital Ownership NFT representing a backer's pro-rata revenue share
///         and rage-quit refund rights in a Stableon ProofCrowd campaign.
contract ProofPassNFT is ERC721, Ownable {
    address public vault;

    event VaultSet(address indexed vault);

    error ZeroAddress();
    error OnlyVault();
    error VaultAlreadySet();

    constructor() ERC721("Stableon ProofPass", "PROOF") Ownable(msg.sender) {}

    modifier onlyVault() {
        if (msg.sender != vault) revert OnlyVault();
        _;
    }

    function setVault(address vault_) external onlyOwner {
        if (vault_ == address(0)) revert ZeroAddress();
        if (vault != address(0)) revert VaultAlreadySet();
        vault = vault_;
        emit VaultSet(vault_);
    }

    function mint(address to, uint256 tokenId) external onlyVault {
        _safeMint(to, tokenId);
    }

    function burn(uint256 tokenId) external onlyVault {
        _burn(tokenId);
    }

    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = super._update(to, tokenId, auth);
        if (from != address(0) && to != address(0) && vault != address(0)) {
            IProofCrowdVaultHooks(vault).onPassTransfer(tokenId, from, to);
        }
    }
}
