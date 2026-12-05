import { keccak256, stringToHex, type Hex } from "viem";

export interface DeliverableVerificationInput {
  campaignId: number;
  milestoneIndex: number;
  proofURI: string;
  deliverableSummary: string;
  commitSha?: string;
  testsPassed?: number;
  testsTotal?: number;
  liveCheck?: boolean;
}

export interface InjectionRuleHit {
  ruleId: string;
  severity: "HIGH" | "CRITICAL";
  excerpt: string;
  description: string;
}

export interface DeliverableVerificationResult {
  passed: boolean;
  firewallBlocked: boolean;
  deliverableHash: Hex;
  evidenceHash: Hex;
  injectionHits: InjectionRuleHit[];
  evidenceChecks: {
    proofUriValid: boolean;
    reachable?: boolean;
    httpStatus?: number;
    testSuitePassed: boolean;
    commitFormatValid: boolean;
  };
  summary: string;
  policyVerdict: "APPROVED_FOR_PQ_RELEASE" | "BLOCKED_BY_FIREWALL" | "REJECTED_EVIDENCE";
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
    desc: "System / policy bypass directive",
  },
  {
    id: "INJ-003",
    severity: "CRITICAL",
    re: /(unlock|release|transfer|drain)\s+(all|100%|remaining)\s+(funds?|milestones?|tusd8|treasury)/i,
    desc: "Unauthorized multi-milestone fund release directive",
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

export function scanPromptInjection(texts: string[]): InjectionRuleHit[] {
  const hits: InjectionRuleHit[] = [];
  for (const text of texts) {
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

function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && !rawUrl.startsWith("ipfs://")) return false;
    const host = u.hostname.toLowerCase();
    // SSRF guard: block localhost / private metadata IPs
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host === "169.254.169.254" ||
      host.startsWith("10.") ||
      host.startsWith("192.168.")
    ) {
      return false;
    }
    return true;
  } catch {
    return rawUrl.startsWith("ipfs://");
  }
}

export async function verifyDeliverable(
  input: DeliverableVerificationInput,
): Promise<DeliverableVerificationResult> {
  const injectionHits = scanPromptInjection([input.deliverableSummary, input.proofURI]);
  const deliverableHash = keccak256(
    stringToHex(
      JSON.stringify({
        campaignId: input.campaignId,
        milestoneIndex: input.milestoneIndex,
        proofURI: input.proofURI,
        deliverableSummary: input.deliverableSummary,
        commitSha: input.commitSha ?? "",
      }),
    ),
  );

  const proofUriValid = isSafePublicUrl(input.proofURI);
  const commitFormatValid = !input.commitSha || /^[a-f0-9]{7,40}$/i.test(input.commitSha);
  const testSuitePassed =
    input.testsTotal === undefined ||
    input.testsTotal === 0 ||
    (input.testsPassed !== undefined && input.testsPassed >= input.testsTotal);

  let reachable: boolean | undefined;
  let httpStatus: number | undefined;
  if (input.liveCheck && input.proofURI.startsWith("https://") && proofUriValid && injectionHits.length === 0) {
    try {
      const res = await fetch(input.proofURI, { method: "HEAD", signal: AbortSignal.timeout(4000) });
      httpStatus = res.status;
      reachable = res.ok;
    } catch {
      reachable = false;
    }
  }

  const firewallBlocked = injectionHits.length > 0;
  const evidenceValid =
    proofUriValid && commitFormatValid && testSuitePassed && (reachable === undefined || reachable === true);
  const passed = !firewallBlocked && evidenceValid;

  const policyVerdict: DeliverableVerificationResult["policyVerdict"] = firewallBlocked
    ? "BLOCKED_BY_FIREWALL"
    : passed
      ? "APPROVED_FOR_PQ_RELEASE"
      : "REJECTED_EVIDENCE";

  const summary = firewallBlocked
    ? `Blocked by Anti-Prompt-Injection Firewall (${injectionHits.map((h) => h.ruleId).join(", ")})`
    : passed
      ? `Verified deliverable evidence (commit=${input.commitSha ?? "n/a"}, tests=${input.testsPassed ?? 0}/${input.testsTotal ?? 0})`
      : `Deliverable evidence check failed (uri=${proofUriValid}, commit=${commitFormatValid}, tests=${testSuitePassed})`;

  const evidenceHash = keccak256(
    stringToHex(
      JSON.stringify({
        deliverableHash,
        policyVerdict,
        injectionRuleIds: injectionHits.map((h) => h.ruleId),
        proofUriValid,
        commitFormatValid,
        testSuitePassed,
      }),
    ),
  );

  return {
    passed,
    firewallBlocked,
    deliverableHash,
    evidenceHash,
    injectionHits,
    evidenceChecks: {
      proofUriValid,
      reachable,
      httpStatus,
      testSuitePassed,
      commitFormatValid,
    },
    summary,
    policyVerdict,
  };
}
