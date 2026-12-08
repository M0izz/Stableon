import { NextResponse } from "next/server";
import { keccak256, stringToHex } from "viem";
import { hashDeliverable, isSafePublicUrl, scanPromptInjection } from "@/lib/security";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      campaignId?: number;
      milestoneIndex?: number;
      proofURI?: string;
      deliverableSummary?: string;
      commitSha?: string;
      testsPassed?: number;
      testsTotal?: number;
    };

    const campaignId = Number(body.campaignId ?? 1);
    const milestoneIndex = Number(body.milestoneIndex ?? 0);
    const proofURI = String(body.proofURI ?? "");
    const deliverableSummary = String(body.deliverableSummary ?? "");
    const commitSha = body.commitSha ? String(body.commitSha) : undefined;
    const testsPassed = body.testsPassed !== undefined ? Number(body.testsPassed) : undefined;
    const testsTotal = body.testsTotal !== undefined ? Number(body.testsTotal) : undefined;

    const injectionHits = scanPromptInjection([deliverableSummary, proofURI]);
    const deliverableHash = hashDeliverable({
      campaignId,
      milestoneIndex,
      proofURI,
      deliverableSummary,
      commitSha,
    });

    const proofUriValid = isSafePublicUrl(proofURI);
    const commitFormatValid = !commitSha || /^[a-f0-9]{7,40}$/i.test(commitSha);
    const testSuitePassed =
      testsTotal === undefined || testsTotal === 0 || (testsPassed !== undefined && testsPassed >= testsTotal);

    const firewallBlocked = injectionHits.length > 0;
    const analysisMode = "deterministic-firewall" as const;
    const passed = !firewallBlocked && proofUriValid && commitFormatValid && testSuitePassed;
    const policyVerdict = firewallBlocked
      ? "BLOCKED_BY_FIREWALL"
      : passed
        ? "APPROVED_FOR_PQ_RELEASE"
        : "REJECTED_EVIDENCE";

    const summary = firewallBlocked
      ? `Blocked by Anti-Prompt-Injection Firewall (${injectionHits.map((h) => h.ruleId).join(", ")})`
      : passed
        ? `Verified deliverable [${analysisMode}] (commit=${commitSha ?? "n/a"}, tests=${testsPassed ?? 0}/${testsTotal ?? 0})`
        : `Evidence check failed (uri=${proofUriValid}, commit=${commitFormatValid}, tests=${testSuitePassed})`;

    const evidenceHash = keccak256(
      stringToHex(
        JSON.stringify({
          deliverableHash,
          policyVerdict,
          analysisMode,
          injectionRuleIds: injectionHits.map((h) => h.ruleId),
          proofUriValid,
          commitFormatValid,
          testSuitePassed,
        }),
      ),
    );

    return NextResponse.json({
      passed,
      firewallBlocked,
      analysisMode,
      deliverableHash,
      evidenceHash,
      injectionHits,
      evidenceChecks: { proofUriValid, commitFormatValid, testSuitePassed },
      summary,
      policyVerdict,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid verification request" },
      { status: 400 },
    );
  }
}
