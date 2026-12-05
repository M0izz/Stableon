import { NextResponse } from "next/server";
import type { Address, Hex } from "viem";
import { buildPayrollMerkleClient } from "@/lib/security";

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      entries?: Array<{ wallet: Address; role: string; shareBps: number; salt: Hex }>;
    };
    return NextResponse.json(buildPayrollMerkleClient(body.entries ?? []));
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Failed" }, { status: 400 });
  }
}
