import { NextResponse } from "next/server";
import { requireStudioApiAuth } from "@/lib/studio/api-auth";
import { loadMachineStats } from "@/lib/studio/machine";

export const dynamic = "force-dynamic";

export async function GET() {
  const denied = await requireStudioApiAuth();
  if (denied) return denied;
  const machine = await loadMachineStats().catch(() => null);
  return NextResponse.json({ machine });
}
