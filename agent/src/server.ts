import { createServer } from "node:http";
import { type Address, type Hex } from "viem";
import { detectHandleSpoofing, verifyPayeeOnChain } from "./cop.js";
import { buildPayrollMerklePackage } from "./merklePayroll.js";
import { generatePqHashChain, verifyPqPreimage } from "./pqChain.js";
import { verifyDeliverable } from "./verifier.js";

const PORT = Number(process.env.AGENT_PORT ?? 4100);
const MAX_BODY_BYTES = 65_536;
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN?.trim() || "http://localhost:3000";

function jsonResponse(res: import("node:http").ServerResponse, status: number, payload: unknown) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  });
  res.end(JSON.stringify(payload, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
}

async function readJsonBody(req: import("node:http").IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new Error("Request body exceeds 64KB limit");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
}

const server = createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    jsonResponse(res, 204, {});
    return;
  }

  try {
    if (req.method === "GET" && req.url === "/health") {
      jsonResponse(res, 200, {
        status: "ok",
        service: "stableon-proofcrowd-verifier-agent",
        mcpCommand: "pnpm --filter @stableon/agent mcp",
      });
      return;
    }

    if (req.method === "POST" && req.url === "/verify-deliverable") {
      const body = await readJsonBody(req);
      const result = await verifyDeliverable({
        campaignId: Number(body.campaignId ?? 1),
        milestoneIndex: Number(body.milestoneIndex ?? 0),
        proofURI: String(body.proofURI ?? ""),
        deliverableSummary: String(body.deliverableSummary ?? ""),
        commitSha: body.commitSha ? String(body.commitSha) : undefined,
        testsPassed: body.testsPassed !== undefined ? Number(body.testsPassed) : undefined,
        testsTotal: body.testsTotal !== undefined ? Number(body.testsTotal) : undefined,
        liveCheck: Boolean(body.liveCheck),
      });
      jsonResponse(res, 200, result);
      return;
    }

    if (req.method === "POST" && req.url === "/verify-payee") {
      const body = await readJsonBody(req);
      const claimedHandle = String(body.claimedHandle ?? "");
      const knownHandles = Array.isArray(body.knownHandles) ? body.knownHandles.map(String) : [];
      if (body.registryAddress && body.wallet) {
        const result = await verifyPayeeOnChain({
          rpcUrl: process.env.AEVUM_RPC_URL?.trim() || undefined,
          registryAddress: String(body.registryAddress) as Address,
          wallet: String(body.wallet) as Address,
          claimedHandle,
          knownHandles,
        });
        jsonResponse(res, 200, result);
        return;
      }
      const spoof = detectHandleSpoofing(claimedHandle, knownHandles);
      jsonResponse(res, 200, {
        offlineSpoofCheckOnly: true,
        riskLevel: spoof.homoglyphFlags.length > 0 ? "CRITICAL_SPOOF" : "SAFE",
        ...spoof,
      });
      return;
    }

    if (req.method === "POST" && req.url === "/pq-chain") {
      const body = await readJsonBody(req);
      const steps = Number(body.steps ?? 3);
      const bundle = generatePqHashChain(steps);
      jsonResponse(res, 200, bundle);
      return;
    }

    if (req.method === "POST" && req.url === "/pq-verify") {
      const body = await readJsonBody(req);
      const valid = verifyPqPreimage(String(body.preimage) as Hex, String(body.commitment) as Hex);
      jsonResponse(res, 200, { valid });
      return;
    }

    if (req.method === "POST" && req.url === "/payroll-merkle") {
      const body = await readJsonBody(req);
      const entries = (body.entries as Array<{ wallet: Address; role: string; shareBps: number; salt: Hex }>) ?? [];
      const pkg = buildPayrollMerklePackage(entries);
      jsonResponse(res, 200, pkg);
      return;
    }

    jsonResponse(res, 404, { error: "Not found" });
  } catch (err) {
    jsonResponse(res, 400, { error: err instanceof Error ? err.message : "Bad request" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Stableon Verifier Agent listening on http://127.0.0.1:${PORT}`);
});
