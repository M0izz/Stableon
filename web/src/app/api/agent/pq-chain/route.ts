import { NextResponse } from "next/server";
import { generatePqHashChainClient } from "@/lib/security";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { steps?: number };
    const steps = Math.min(20, Math.max(1, Number(body.steps ?? 3)));
    return NextResponse.json(generatePqHashChainClient(steps));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Failed" }, { status: 400 });
  }
}
