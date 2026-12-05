import { keccak256, toHex, type Hex } from "viem";
import { randomBytes } from "node:crypto";

export interface PqHashChainBundle {
  steps: number;
  seed: Hex;
  /** ordered from step 0 (seed) to step N (on-chain commitment) */
  chain: Hex[];
  /** initial commitment H^N(seed) placed on-chain at campaign creation */
  rootCommitment: Hex;
  /** preimages ordered for milestone 0, 1, ..., N-1 */
  milestonePreimages: Hex[];
}

/**
 * Generates an N-step Post-Quantum Keccak hash chain:
 *   h_0 = seed
 *   h_k = keccak256(h_{k-1})
 * On-chain stores h_N.
 * Milestone 0 reveals h_{N-1}, Milestone 1 reveals h_{N-2}, etc.
 */
export function generatePqHashChain(steps: number, customSeed?: Hex): PqHashChainBundle {
  if (steps < 1 || steps > 20) {
    throw new Error("Hash chain steps must be between 1 and 20");
  }
  const seed: Hex = customSeed ?? toHex(randomBytes(32));
  const chain: Hex[] = [seed];
  let current = seed;
  for (let i = 0; i < steps; i++) {
    current = keccak256(current);
    chain.push(current);
  }
  const rootCommitment = chain[chain.length - 1];
  const milestonePreimages: Hex[] = [];
  for (let m = 0; m < steps; m++) {
    milestonePreimages.push(chain[steps - 1 - m]);
  }
  return {
    steps,
    seed,
    chain,
    rootCommitment,
    milestonePreimages,
  };
}

export function verifyPqPreimage(preimage: Hex, expectedCommitment: Hex): boolean {
  return keccak256(preimage).toLowerCase() === expectedCommitment.toLowerCase();
}
