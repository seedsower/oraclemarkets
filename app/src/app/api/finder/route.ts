import { NextResponse } from "next/server";

/**
 * Retired: the old finder list stored usernames. The debate finder's queue is
 * /api/admin/debates (post ids and claims only).
 */
export function GET() {
  return NextResponse.json({ updatedAt: null, items: [] }, { status: 410 });
}
