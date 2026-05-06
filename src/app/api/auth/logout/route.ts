import { NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { getDb } from "@/lib/db/client";
import { createClient } from "@/lib/supabase/server";

export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    const db = getDb();
    await recordAudit(db, { actor: "user", action: "logout", userId: user.id });
  }

  await supabase.auth.signOut();
  return NextResponse.json({ ok: true });
}
