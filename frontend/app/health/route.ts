import { connection, NextResponse } from "next/server";
import { ATLAS_VERSION, utcNow } from "@/lib/atlas/store";

export async function GET() {
  await connection();
  return NextResponse.json({
    status: "ok",
    service: "atlas-backend",
    version: ATLAS_VERSION,
    timestamp: utcNow(),
  });
}
