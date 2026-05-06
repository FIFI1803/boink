import { redirect } from "next/navigation";
import { LogoutButton } from "@/components/logout-button";
import { createClient } from "@/lib/supabase/server";

export default async function HomePage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="border-border-subtle w-full max-w-md space-y-6 rounded-lg border p-6">
        <div>
          <h1 className="text-2xl font-semibold">boink!</h1>
          <p className="text-fg-muted mt-1 text-sm">
            Phase 0 — you are signed in. The dashboard arrives in Phase 1.
          </p>
        </div>
        <LogoutButton />
      </div>
    </main>
  );
}
