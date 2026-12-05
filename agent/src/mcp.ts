import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPublicClient, http, type Address, type Hex } from "viem";
import { z } from "zod";
import { aevumTestnet, proofCrowdVaultAbi } from "@aevum-kit/aevum";
import { detectHandleSpoofing, verifyPayeeOnChain } from "./cop.js";
import { buildPayrollMerklePackage } from "./merklePayroll.js";
import { generatePqHashChain } from "./pqChain.js";
import { verifyDeliverable } from "./verifier.js";

const server = new McpServer({
  name: "stableon-proofcrowd-mcp",
  version: "0.1.0",
});

server.registerTool(
  "stableon_verify_payee",
  {
    description:
      "Confirmation of Payee (CoP): verify wallet/handle identity against ERC-8004 Registry and detect homoglyph or typosquatting spoofing.",
    inputSchema: {
      registryAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional(),
      wallet: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
      claimedHandle: z.string(),
      knownHandles: z.array(z.string()).optional(),
    },
  },
  async ({ registryAddress, wallet, claimedHandle, knownHandles }) => {
    const spoof = detectHandleSpoofing(claimedHandle, knownHandles ?? []);
    if (!registryAddress) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              offlineSpoofCheckOnly: true,
              safeSyntax: spoof.homoglyphFlags.length === 0,
              ...spoof,
            }),
          },
        ],
      };
    }
    const result = await verifyPayeeOnChain({
      registryAddress: registryAddress as Address,
      wallet: wallet as Address,
      claimedHandle,
      knownHandles,
    });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(result, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
        },
      ],
    };
  },
);

server.registerTool(
  "stableon_verify_deliverable",
  {
    description:
      "Run Stableon's Anti-Prompt-Injection Firewall and deterministic deliverable evidence verifier before releasing a Post-Quantum hash-chain preimage.",
    inputSchema: {
      campaignId: z.number().int().nonnegative(),
      milestoneIndex: z.number().int().nonnegative(),
      proofURI: z.string(),
      deliverableSummary: z.string(),
      commitSha: z.string().optional(),
      testsPassed: z.number().int().nonnegative().optional(),
      testsTotal: z.number().int().nonnegative().optional(),
      liveCheck: z.boolean().optional(),
    },
  },
  async (args) => {
    const result = await verifyDeliverable(args);
    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
    };
  },
);

server.registerTool(
  "stableon_generate_pq_chain",
  {
    description:
      "Generate an N-step Post-Quantum Keccak hash chain commitment and milestone preimages for ProofCrowdVault.",
    inputSchema: {
      steps: z.number().int().min(1).max(20),
    },
  },
  async ({ steps }) => {
    const bundle = generatePqHashChain(steps);
    return {
      content: [{ type: "text", text: JSON.stringify(bundle) }],
    };
  },
);

server.registerTool(
  "stableon_build_payroll_merkle",
  {
    description:
      "Build a privacy-preserving Selective-Disclosure Merkle package for confidential contributor payroll splits.",
    inputSchema: {
      entries: z.array(
        z.object({
          wallet: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
          role: z.string(),
          shareBps: z.number().int().positive().max(10000),
          salt: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
        }),
      ),
    },
  },
  async ({ entries }) => {
    const pkg = buildPayrollMerklePackage(
      entries.map((e) => ({
        wallet: e.wallet as Address,
        role: e.role,
        shareBps: e.shareBps,
        salt: e.salt as Hex,
      })),
    );
    return {
      content: [{ type: "text", text: JSON.stringify(pkg) }],
    };
  },
);

server.registerTool(
  "stableon_get_campaign_status",
  {
    description: "Read live campaign state and rage-quit eligibility from ProofCrowdVault on Aevum testnet.",
    inputSchema: {
      vaultAddress: z.string().regex(/^0x[a-fA-F0-9]{40}$/),
      campaignId: z.number().int().positive(),
    },
  },
  async ({ vaultAddress, campaignId }) => {
    const client = createPublicClient({
      chain: aevumTestnet,
      transport: http(aevumTestnet.rpcUrls.default.http[0]),
    });
    const [campaign, rageQuitEligible] = await Promise.all([
      client.readContract({
        address: vaultAddress as Address,
        abi: proofCrowdVaultAbi,
        functionName: "getCampaign",
        args: [BigInt(campaignId)],
      }),
      client.readContract({
        address: vaultAddress as Address,
        abi: proofCrowdVaultAbi,
        functionName: "isRageQuitEligible",
        args: [BigInt(campaignId)],
      }),
    ]);
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            { campaign, rageQuitEligible },
            (_, v) => (typeof v === "bigint" ? v.toString() : v),
          ),
        },
      ],
    };
  },
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("MCP server failed:", err);
  process.exit(1);
});
