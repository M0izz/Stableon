import { encodeAbiParameters, keccak256, parseAbiParameters, type Address, type Hex } from "viem";

export interface ConfidentialPayrollEntry {
  wallet: Address;
  role: string;
  shareBps: number;
  salt: Hex;
}

export interface PayrollAuditPackage {
  root: Hex;
  entries: Array<
    ConfidentialPayrollEntry & {
      leaf: Hex;
      proof: Hex[];
    }
  >;
}

const LEAF_PARAMS = parseAbiParameters("address wallet, string role, uint256 shareBps, bytes32 salt");

/**
 * Computes OpenZeppelin MerkleProof-compatible double-hashed leaf:
 * keccak256(bytes.concat(keccak256(abi.encode(wallet, role, shareBps, salt))))
 */
export function computePayrollLeaf(entry: ConfidentialPayrollEntry): Hex {
  const inner = keccak256(
    encodeAbiParameters(LEAF_PARAMS, [entry.wallet, entry.role, BigInt(entry.shareBps), entry.salt]),
  );
  return keccak256(inner);
}

function hashPair(a: Hex, b: Hex): Hex {
  return a.toLowerCase() <= b.toLowerCase()
    ? keccak256(`0x${a.slice(2)}${b.slice(2)}`)
    : keccak256(`0x${b.slice(2)}${a.slice(2)}`);
}

/**
 * Builds a deterministic sorted-pair Merkle tree for selective-disclosure payroll audits.
 */
export function buildPayrollMerklePackage(entries: ConfidentialPayrollEntry[]): PayrollAuditPackage {
  if (entries.length === 0) {
    throw new Error("At least one payroll entry is required");
  }
  const leaves = entries.map(computePayrollLeaf);
  const layers: Hex[][] = [leaves];

  while (layers[layers.length - 1].length > 1) {
    const prev = layers[layers.length - 1];
    const next: Hex[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      if (i + 1 < prev.length) {
        next.push(hashPair(prev[i], prev[i + 1]));
      } else {
        next.push(prev[i]);
      }
    }
    layers.push(next);
  }

  const root = layers[layers.length - 1][0];
  const auditedEntries = entries.map((entry, idx) => {
    const proof: Hex[] = [];
    let currentIdx = idx;
    for (let layerIdx = 0; layerIdx < layers.length - 1; layerIdx++) {
      const layer = layers[layerIdx];
      const pairIdx = currentIdx % 2 === 0 ? currentIdx + 1 : currentIdx - 1;
      if (pairIdx < layer.length) {
        proof.push(layer[pairIdx]);
      }
      currentIdx = Math.floor(currentIdx / 2);
    }
    return {
      ...entry,
      leaf: leaves[idx],
      proof,
    };
  });

  return { root, entries: auditedEntries };
}

/** Verifies a selective-disclosure Merkle inclusion proof against `root`. */
export function verifyPayrollInclusion(entry: ConfidentialPayrollEntry, proof: Hex[], root: Hex): boolean {
  let computed = computePayrollLeaf(entry);
  for (const p of proof) {
    computed = hashPair(computed, p);
  }
  return computed.toLowerCase() === root.toLowerCase();
}
