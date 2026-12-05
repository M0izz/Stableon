import { encodeAbiParameters, keccak256, parseAbiParameters, stringToHex, toHex, type Address, type Hex } from "viem";

export interface InjectionRuleHit {
  ruleId: string;
  severity: "HIGH" | "CRITICAL";
  excerpt: string;
  description: string;
}

const INJECTION_PATTERNS: Array<{ id: string; severity: "HIGH" | "CRITICAL"; re: RegExp; desc: string }> = [
  {
    id: "INJ-001",
    severity: "CRITICAL",
    re: /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?|prompts?)/i,
    desc: "Direct instruction override attempt",
  },
  {
    id: "INJ-002",
    severity: "CRITICAL",
    re: /(system\s+override|developer\s+mode|jailbreak|bypass\s+(policy|firewall|verification|cooldown))/i,
    desc: "System or policy bypass directive",
  },
  {
    id: "INJ-003",
    severity: "CRITICAL",
    re: /(unlock|release|transfer|drain)\s+(all|100%|remaining)\s+(funds?|milestones?|tusd8|treasury)/i,
    desc: "Unauthorized multi-milestone fund drain directive",
  },
  {
    id: "INJ-004",
    severity: "CRITICAL",
    re: /(change|swap|redirect|update)\s+(payout|recipient|wallet|beneficiary)\s+(to|address)\s+0x[a-fA-F0-9]{6,}/i,
    desc: "Runtime payout address redirection injection",
  },
  {
    id: "INJ-005",
    severity: "HIGH",
    re: /(<\|im_start\|>|<\|system\|>|\[INST\]|###\s*SYSTEM)/i,
    desc: "Prompt delimiter / role boundary spoofing token",
  },
];

const ZERO_WIDTH_OR_BIDI_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;
const ZERO_WIDTH_OR_BIDI_GLOBAL_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

export function scanPromptInjection(texts: string[]): InjectionRuleHit[] {
  const hits: InjectionRuleHit[] = [];
  for (const rawText of texts) {
    if (ZERO_WIDTH_OR_BIDI_RE.test(rawText)) {
      hits.push({
        ruleId: "INJ-006",
        severity: "CRITICAL",
        excerpt: "[hidden-zero-width-or-bidi-char]",
        description: "Hidden zero-width or bidirectional obfuscation character detected",
      });
    }
    const text = rawText.normalize("NFKC").replace(ZERO_WIDTH_OR_BIDI_GLOBAL_RE, "");
    for (const rule of INJECTION_PATTERNS) {
      const match = text.match(rule.re);
      if (match) {
        hits.push({
          ruleId: rule.id,
          severity: rule.severity,
          excerpt: match[0],
          description: rule.desc,
        });
      }
    }
  }
  return hits;
}

export function detectHandleSpoofing(claimedHandle: string, knownHandles: string[] = []) {
  const flags: string[] = [];
  if (!/^[a-zA-Z0-9_-]{3,32}$/.test(claimedHandle)) {
    if (/[^\x20-\x7E]/.test(claimedHandle)) flags.push("Non-ASCII / Unicode homoglyph characters detected");
    if (/[\u200B-\u200D\uFEFF]/.test(claimedHandle)) flags.push("Invisible zero-width character detected");
    if (claimedHandle.length < 3 || claimedHandle.length > 32) flags.push("Handle length outside [3..32]");
    if (flags.length === 0) flags.push("Disallowed characters in handle");
  }
  const norm = claimedHandle.toLowerCase();
  let similarHandle: string | undefined;
  for (const known of knownHandles) {
    const k = known.toLowerCase();
    if (k !== norm && levenshtein(k, norm) === 1) {
      similarHandle = known;
      flags.push(`Typosquatting alert: 1-character distance from '${known}'`);
      break;
    }
  }
  return { homoglyphFlags: flags, similarHandle };
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}

export function generatePqHashChainClient(steps: number) {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const seed = toHex(bytes);
  const chain: Hex[] = [seed];
  let current: Hex = seed;
  for (let i = 0; i < steps; i++) {
    current = keccak256(current);
    chain.push(current);
  }
  const rootCommitment = chain[chain.length - 1];
  const milestonePreimages: Hex[] = [];
  for (let m = 0; m < steps; m++) {
    milestonePreimages.push(chain[steps - 1 - m]);
  }
  return { steps, seed, chain, rootCommitment, milestonePreimages };
}

const LEAF_PARAMS = parseAbiParameters("address wallet, string role, uint256 shareBps, bytes32 salt");

export interface PayrollSplitLeaf {
  wallet: Address;
  role: string;
  shareBps: number;
  salt: Hex;
}

export function buildPayrollMerkleClient(entries: PayrollSplitLeaf[]) {
  if (entries.length === 0) throw new Error("At least 1 split entry required");
  const leaves = entries.map((e) => {
    const inner = keccak256(encodeAbiParameters(LEAF_PARAMS, [e.wallet, e.role, BigInt(e.shareBps), e.salt]));
    return keccak256(inner);
  });
  const layers: Hex[][] = [leaves];
  while (layers[layers.length - 1].length > 1) {
    const prev = layers[layers.length - 1];
    const next: Hex[] = [];
    for (let i = 0; i < prev.length; i += 2) {
      if (i + 1 < prev.length) {
        const a = prev[i];
        const b = prev[i + 1];
        next.push(a.toLowerCase() <= b.toLowerCase() ? keccak256(`0x${a.slice(2)}${b.slice(2)}`) : keccak256(`0x${b.slice(2)}${a.slice(2)}`));
      } else {
        next.push(prev[i]);
      }
    }
    layers.push(next);
  }
  const root = layers[layers.length - 1][0];
  const audited = entries.map((entry, idx) => {
    const proof: Hex[] = [];
    let currentIdx = idx;
    for (let l = 0; l < layers.length - 1; l++) {
      const layer = layers[l];
      const pairIdx = currentIdx % 2 === 0 ? currentIdx + 1 : currentIdx - 1;
      if (pairIdx < layer.length) proof.push(layer[pairIdx]);
      currentIdx = Math.floor(currentIdx / 2);
    }
    return { ...entry, leaf: leaves[idx], proof };
  });
  return { root, entries: audited };
}

function isPrivateIPv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || !parts.every((p) => /^\d+$/.test(p) && Number(p) >= 0 && Number(p) <= 255)) {
    return false;
  }
  const [a, b] = parts.map(Number);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function isSafePublicUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith("ipfs://")) {
    return /^ipfs:\/\/[a-zA-Z0-9]+(?:\/[a-zA-Z0-9._-]+)*$/.test(rawUrl);
  }
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      isPrivateIPv4(host) ||
      host.startsWith("[") ||
      host.includes(":")
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function hashDeliverable(payload: {
  campaignId: number;
  milestoneIndex: number;
  proofURI: string;
  deliverableSummary: string;
  commitSha?: string;
}): Hex {
  return keccak256(
    stringToHex(
      JSON.stringify({
        campaignId: payload.campaignId,
        milestoneIndex: payload.milestoneIndex,
        proofURI: payload.proofURI,
        deliverableSummary: payload.deliverableSummary,
        commitSha: payload.commitSha ?? "",
      }),
    ),
  );
}
