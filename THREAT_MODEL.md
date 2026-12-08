# Threat Model & Security Guarantees — Stableon ProofCrowd

This document maps concrete attack vectors to their on-chain and off-chain defenses, shows where each guarantee is tested, and explicitly states what this prototype does **not** cover.

---

## 1. Threat Matrix & Verified Controls

| Attack / Threat Vector | Guardrail & Mechanism | Where Implemented | Verified By |
|---|---|---|---|
| **Fee-on-transfer or lying token accounting** | Balance-delta assertion (`balAfter - balBefore == amount`) reverts `FeeOnTransferUnsupported` | `ProofCrowdVault.sol` (`fundCampaign`, `fundCampaignWithAuthorization`) | `M8` in `agent/src/mutationCheck.ts` |
| **Reentrancy on funding, attesting, claiming, or `registerPassport`** | OpenZeppelin `ReentrancyGuard` + Checks-Effects-Interactions ordering | `ProofCrowdVault.sol`, `ERC8004Registry.sol` | `test_SecurityAudit_SingleSetVault_FundingLock_And_RegistryReentrancy` (`contracts/test/ProofCrowd.t.sol`) |
| **Unauthorized `ProofPassNFT` mint/burn hijacking** | Single-use `setVault` (`VaultAlreadySet` revert once set) + `onlyVault` modifier | `ProofPassNFT.sol` | `test_SecurityAudit_SingleSetVault_FundingLock_And_RegistryReentrancy` |
| **Late backing dilution after first milestone passes** | Locks `fundCampaign` once `nextMilestoneIndex > 0` or Milestone 0 leaves `Pending` | `ProofCrowdVault.sol` (`_recordFundingState`) | `test_SecurityAudit_SingleSetVault_FundingLock_And_RegistryReentrancy` |
| **EIP-3009 cross-campaign or cross-contract signature replay** | `authorizationNonce` binds `(AEVUM_FUND_V1 / AEVUM_SERVICE_V1, vault, chainid, campaignId, from, salt)` | `ProofCrowdVault.sol`, `packages/aevum/src/eip3009.ts` | `test_FullLifecycle_...` & `AevumForkTest` |
| **Rage-quit royalty dilution after partial refund** | Tracks `activeStakeAmount` separately from cumulative `totalFunded`; burns/marks `refunded` | `ProofCrowdVault.sol` (`rageQuit`, `_processServiceRevenue`) | `test_BackerFreezeQuorum_And_RageQuitRefund` |
| **Royalty theft across secondary `ProofPassNFT` transfers** | `_update` hook notifies vault (`onPassTransfer`) to snapshot seller royalties (`claimableTransferredRoyalties`) before mint/transfer completes | `ProofPassNFT.sol`, `ProofCrowdVault.sol` | `test_FullLifecycle_...` |
| **Unicode homoglyph & address poisoning in payee handles** | On-chain `_tryNormalizeHandle` restricts handles to ASCII `[a-z0-9_-]` (3..32 chars) + off-chain Levenshtein=1 typosquat detector | `ERC8004Registry.sol`, `agent/src/cop.ts` | `test_ConfirmationOfPayeeBlocksSpoofingAndPoisoning`, `M4`/`M5` in `mutationCheck.ts` |
| **Prompt injection in AI deliverable summaries** | Deterministic quarantine (`INJ-001`..`INJ-006`) + NFKC/zero-width strip executes before any LLM or hash commit | `agent/src/verifier.ts`, `web/src/lib/security.ts` | `M1`/`M2` in `mutationCheck.ts`, 100 seeded scenarios in `agent/src/selftest.ts` |
| **SSRF via `proofURI` fetching** | Strict HTTPS/IPFS check blocking localhost, IPv6 literals, private RFC1918/link-local IPv4 ranges, and redirects | `agent/src/verifier.ts` (`isSafePublicUrl`) | `M3` in `mutationCheck.ts`, seeded SSRF tests in `agent/src/selftest.ts` |
| **ECDSA key compromise / rapid sequential fund drain** | Post-Quantum Keccak hash ladder (`keccak256(pqPreimage) == pqHashChainCommitment`) + `minMilestoneCooldown` | `ProofCrowdVault.sol` (`attestMilestone`, `rotatePqHashChain`) | `test_VelocityCircuitBreaker_And_PqKeyRotation`, `M6` in `mutationCheck.ts` |
| **Malicious verifier / stalled team collusion** | `challengeWindow` + `20%` `FREEZE_QUORUM_BPS` backer `voteFreezeMilestone` trips circuit breaker -> unlocks `rageQuit` | `ProofCrowdVault.sol` | `test_BackerFreezeQuorum_And_RageQuitRefund` + live Campaign #2 in [`docs/EVIDENCE.md`](docs/EVIDENCE.md) |
| **Public salary/vendor leakage on block explorer** | Anchors only double-hashed `payrollMerkleRoot` on-chain; isolated inclusion checked via `verifyPayrollLeaf` | `ProofCrowdVault.sol`, `agent/src/merklePayroll.ts` | `M7` in `mutationCheck.ts` |
| **Canceling or incompatible Cancun EVM opcodes (`MCOPY`, `TSTORE`, `BLOBHASH`)** | Compiled with `evm_version = "shanghai"` (`solc 0.8.24`) and bytecode-scanned | `tools/check-shanghai.mjs`, `agent/src/preflightAevum.ts` | `pnpm compile:contracts` + `pnpm preflight:aevum` |

---

## 2. What These Claims Do **Not** Cover (Honest Boundaries)

1. **Testnet-Only & Unaudited:** Contracts are deployed on QDay Aevum Testnet (`44005`) and have **not** undergone a formal third-party smart contract audit. Do not deploy with real mainnet value without an audit.
2. **Verifier Collusion Risk if Creator == Verifier:** On-chain separation between creator and verifier relies on the campaign creator choosing an independent ERC-8004 Verifier. In our public testnet demo (`Campaign #1` and `Campaign #2` in `docs/EVIDENCE.md`), one funded test address acted across roles to demonstrate every state transition deterministically; production launches must assign distinct verifier keys.
3. **Optional LLM Availability:** `@stableon/agent` defaults to `deterministic-firewall` mode when `OPENAI_API_KEY` is unset (and preserves that exact behavior transparently in `analysisMode`). Semantic LLM review never bypasses `INJ-001`..`INJ-006`.
4. **`tUSD8` External Dependency:** EIP-3009 gasless funding trusts QDay Aevum's `tUSD8` proxy (`0x456569838f1d43009A91ebA4263147Afd7233483`) implementation of `receiveWithAuthorization` and EIP-712 domain (`"tUSD8"`, version `"2"`).
5. **Relayer Liveness for Gasless Mode:** Standard `approve + fundCampaign` works permissionlessly anytime; Gasless EIP-3009 via `/api/relay` requires a funded server `RELAYER_PRIVATE_KEY` (with rate limits of 10 req/min/IP and 200 tx/day).
6. **Windows Host Foundry Limitation:** On Windows hosts blocked from unsigned `forge.exe`, Solidity compilation uses `solc 0.8.24` (`tools/compile-shanghai.mjs`) while full `forge test` / `AevumForkTest` execute in Linux CI (`.github/workflows/ci.yml`).
