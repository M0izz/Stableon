import { NextResponse } from "next/server";
import { TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { defaultNetwork, networkByKey } from "@/lib/env";

export async function GET() {
  const aevum = networkByKey("aevum") ?? defaultNetwork;
  return NextResponse.json(
    {
      schemaVersion: "0.2.0",
      name: "Stableon ProofCrowd Agent",
      description:
        "Autonomous ERC-8004 deliverable verification, Confirmation of Payee anti-spoofing, Post-Quantum Keccak hash-chain gating, and selective-disclosure Merkle payroll service on QDay Aevum.",
      url: "https://github.com/M0izz/Stableon",
      capabilities: {
        streaming: false,
        pushNotifications: false,
        stateTransitionHistory: true,
        mcpTools: [
          "stableon_verify_payee",
          "stableon_verify_deliverable",
          "stableon_generate_pq_chain",
          "stableon_build_payroll_merkle",
          "stableon_get_campaign_status",
        ],
      },
      security: {
        promptInjectionFirewall: ["INJ-001", "INJ-002", "INJ-003", "INJ-004", "INJ-005", "INJ-006"],
        ssrfGuard: true,
        confirmationOfPayee: "ERC8004Registry.verifyPayee",
        postQuantumCommitment: "Keccak256-Lamport-Ladder",
        gaslessStandard: "EIP-3009 ReceiveWithAuthorization",
      },
      networks: [
        {
          chainId: aevum.chain.id,
          name: aevum.label,
          settlementToken: TUSD8_ADDRESS,
          contracts: aevum.contracts,
        },
      ],
      endpoints: {
        verifyDeliverable: "/api/agent/verify",
        pqChain: "/api/agent/pq-chain",
        payrollMerkle: "/api/agent/payroll-merkle",
        gaslessRelay: "/api/relay",
      },
    },
    {
      headers: {
        "Cache-Control": "public, max-age=300",
      },
    },
  );
}
