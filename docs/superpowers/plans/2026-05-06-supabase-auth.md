# Supabase Auth Migration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace passkey/WebAuthn auth with Supabase email+password auth, using Supabase local as the single Postgres for both auth and business data.

**Architecture:** Supabase local provides Postgres + Auth API. Drizzle manages the `public` schema via migrations. `@supabase/ssr` handles JWT session cookies on every request via Next.js middleware. The one user is created via a seed script; sign-up is disabled in Supabase config.

**Tech Stack:** `@supabase/ssr`, `@supabase/supabase-js`, Drizzle ORM, Next.js 16 App Router, Zod

**Spec:** `docs/superpowers/specs/2026-05-06-supabase-auth-design.md`

---

## File Map

| Action | File |
|--------|------|
| Create | `src/middleware.ts` |
| Create | `src/lib/supabase/server.ts` |
| Create | `src/lib/supabase/middleware.ts` |
| Create | `scripts/seed-user.ts` |
| Modify | `src/proxy.ts` |
| Modify | `src/env.ts` |
| Modify | `src/lib/db/schema.ts` |
| Modify | `src/app/api/auth/login/route.ts` (replaces options+verify) |
| Modify | `src/app/api/auth/logout/route.ts` |
| Modify | `src/components/login-form.tsx` |
| Modify | `src/app/page.tsx` |
| Modify | `tests/unit/env.test.ts` |
| Modify | `.env.example` |
| Modify | `drizzle.config.ts` |
| Modify | `supabase/config.toml` (created by `supabase init`) |
| Delete | `src/lib/auth/webauthn.ts` |
| Delete | `src/lib/auth/challenges.ts` |
| Delete | `src/lib/auth/bootstrap.ts` |
| Delete | `src/lib/auth/cookies.ts` |
| Delete | `src/lib/auth/session.ts` |
| Delete | `src/app/enroll/page.tsx` |
| Delete | `src/components/enroll-form.tsx` |
| Delete | `src/app/api/auth/bootstrap/route.ts` |
| Delete | `src/app/api/auth/register/options/route.ts` |
| Delete | `src/app/api/auth/register/verify/route.ts` |
| Delete | `src/app/api/auth/login/options/route.ts` |
| Delete | `src/app/api/auth/login/verify/route.ts` |
| Delete | `scripts/issue-bootstrap.ts` |
| Delete | `tests/unit/bootstrap.test.ts` |
| Delete | `tests/unit/challenges.test.ts` |
| Delete | `tests/unit/session.test.ts` |

---

## Task 1: Initialize Supabase local

**Files:**
- Create: `supabase/config.toml` (via `supabase init`)

- [ ] **Step 1: Check Supabase CLI is installed**

```bash
supabase --version
```

If not installed: `brew install supabase/tap/supabase`

- [ ] **Step 2: Initialize Supabase in the project root**

```bash
supabase init
```

Expected: creates `supabase/` directory with `config.toml`.

- [ ] **Step 3: Disable sign-ups in config.toml**

Open `supabase/config.toml` and set `enable_signup = false` in the `[auth]` section:

```toml
[auth]
enabled = true
# ... other fields ...
enable_signup = false
```

- [ ] **Step 4: Start local Supabase**

```bash
supabase start
```

Expected: prints a table of service URLs and keys. Takes ~60s on first run (pulls Docker images).

- [ ] **Step 5: Note the local credentials**

Run:
```bash
supabase status
```

Copy `API URL`, `anon key`, and `service_role key` — needed in Task 4.

- [ ] **Step 6: Commit Supabase config**

```bash
git add supabase/config.toml supabase/.gitignore
git commit -m "chore: initialize Supabase local"
```

---

## Task 2: Swap packages

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Remove WebAuthn packages**

```bash
pnpm remove @simplewebauthn/browser @simplewebauthn/server
```

- [ ] **Step 2: Add Supabase packages**

```bash
pnpm add @supabase/ssr @supabase/supabase-js
```

- [ ] **Step 3: Verify install**

```bash
pnpm ls @supabase/ssr @supabase/supabase-js
```

Expected: both listed with versions.

- [ ] **Step 4: Commit**

```bash
git add package.json pnpm-lock.yaml
git commit -m "chore: replace simplewebauthn with supabase packages"
```

---

## Task 3: Update env.ts + env.test.ts

**Files:**
- Modify: `src/env.ts`
- Modify: `tests/unit/env.test.ts`

- [ ] **Step 1: Write failing env test first**

Replace `tests/unit/env.test.ts` with:

```typescript
import { describe, expect, it } from "vitest";
import { loadEnv } from "@/env";

const VALID = {
  DATABASE_URL: "postgres://u:p@localhost:5432/finance",
  SUPABASE_URL: "http://localhost:54321",
  SUPABASE_ANON_KEY: "test-anon-key",
  NODE_ENV: "test",
};

describe("loadEnv", () => {
  it("accepts valid env", () => {
    const env = loadEnv(VALID);
    expect(env.SUPABASE_URL).toBe("http://localhost:54321");
    expect(env.SUPABASE_ANON_KEY).toBe("test-anon-key");
  });

  it("rejects missing DATABASE_URL", () => {
    const { DATABASE_URL: _omitted, ...without } = VALID;
    expect(() => loadEnv(without)).toThrow(/DATABASE_URL/);
  });

  it("rejects missing SUPABASE_URL", () => {
    const { SUPABASE_URL: _omitted, ...without } = VALID;
    expect(() => loadEnv(without)).toThrow(/SUPABASE_URL/);
  });

  it("rejects missing SUPABASE_ANON_KEY", () => {
    const { SUPABASE_ANON_KEY: _omitted, ...without } = VALID;
    expect(() => loadEnv(without)).toThrow(/SUPABASE_ANON_KEY/);
  });
});
```

- [ ] **Step 2: Run test to confirm it fails**

```bash
pnpm test:unit -- --reporter=verbose tests/unit/env.test.ts
```

Expected: FAIL — `SUPABASE_URL` and `SUPABASE_ANON_KEY` not in schema.

- [ ] **Step 3: Update src/env.ts**

Replace `src/env.ts` with:

```typescript
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url().or(z.string().startsWith("postgres://")),
  SUPABASE_URL: z.string().url(),
  SUPABASE_ANON_KEY: z.string().min(1),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  ADVISOR_DAILY_TOKEN_BUDGET: z.coerce.number().int().positive().default(200_000),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  return parsed.data;
}

let cached: Env | undefined;
export function env(): Env {
  if (!cached) cached = loadEnv();
  return cached;
}
```

- [ ] **Step 4: Run test to confirm it passes**

```bash
pnpm test:unit -- --reporter=verbose tests/unit/env.test.ts
```

Expected: 4 passing.

- [ ] **Step 5: Commit**

```bash
git add src/env.ts tests/unit/env.test.ts
git commit -m "feat: replace WebAuthn env vars with Supabase env vars"
```

---

## Task 4: Create .env with Supabase credentials

**Files:**
- Create/modify: `.env`

- [ ] **Step 1: Create or update .env**

Run `supabase status` to get the actual key values, then create `.env`:

```bash
# DATABASE_URL points at Supabase local Postgres
DATABASE_URL=postgresql://postgres:postgres@localhost:54322/postgres

# Supabase local (get exact values from `supabase status`)
SUPABASE_URL=http://localhost:54321
SUPABASE_ANON_KEY=<anon key from supabase status>
```

The `SUPABASE_ANON_KEY` value from `supabase status` is a long JWT string — paste it in full.

- [ ] **Step 2: Verify env loads**

```bash
pnpm tsx -e "import('./src/env.ts').then(m => console.log(m.env()))"
```

Expected: prints the env object without throwing.

---

## Task 5: Create Supabase client helpers

**Files:**
- Create: `src/lib/supabase/server.ts`
- Create: `src/lib/supabase/middleware.ts`

- [ ] **Step 1: Create src/lib/supabase/server.ts**

```typescript
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // Server Components can't set cookies — Route Handlers can
          }
        },
      },
    },
  );
}
```

- [ ] **Step 2: Create src/lib/supabase/middleware.ts**

```typescript
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export function createMiddlewareClient(req: NextRequest) {
  let response = NextResponse.next({ request: req });

  const supabase = createServerClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
          response = NextResponse.next({ request: req });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  return { supabase, getResponse: () => response };
}
```

- [ ] **Step 3: Typecheck**

```bash
pnpm typecheck
```

Expected: no errors on the new files (existing errors from WebAuthn code still being alive are OK at this point).

- [ ] **Step 4: Commit**

```bash
git add src/lib/supabase/
git commit -m "feat: add Supabase server and middleware client helpers"
```

---

## Task 6: Update Drizzle schema + generate and edit migration

**Files:**
- Modify: `src/lib/db/schema.ts`
- Create: `src/lib/db/migrations/0001_drop_webauthn_tables.sql`

- [ ] **Step 1: Update src/lib/db/schema.ts**

Replace the entire file with:

```typescript
import {
  bigint,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// -- Enums --------------------------------------------------------------

export const riskToleranceEnum = pgEnum("risk_tolerance", [
  "conservative",
  "moderate",
  "aggressive",
]);

export const auditActorEnum = pgEnum("audit_actor", ["user", "advisor", "system", "cron"]);

// -- Tables -------------------------------------------------------------

/**
 * Single-user app — `user` is effectively a one-row table.
 * id is set by the trigger that fires on auth.users insert.
 */
export const user = pgTable("user", {
  id: uuid("id").primaryKey(),
  baseCurrency: text("base_currency").notNull().default("EUR"),
  locale: text("locale").notNull().default("en-IE"),
  birthYear: integer("birth_year"),
  timeHorizonYears: integer("time_horizon_years"),
  riskTolerance: riskToleranceEnum("risk_tolerance"),
  householdIncomeAnnualBaseCcy: bigint("household_income_annual_base_ccy", {
    mode: "number",
  }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Append-only audit trail for every mutation.
 */
export const auditLog = pgTable("audit_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").references(() => user.id, { onDelete: "set null" }),
  actor: auditActorEnum("actor").notNull(),
  action: text("action").notNull(),
  targetTable: text("target_table"),
  targetId: text("target_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// -- Inferred types -----------------------------------------------------

export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
```

- [ ] **Step 2: Generate the Drizzle migration**

```bash
pnpm db:generate
```

Expected: creates a new file in `src/lib/db/migrations/` named `0001_*.sql`.

- [ ] **Step 3: Open the generated migration file**

Read `src/lib/db/migrations/0001_drop_webauthn_tables.sql` to confirm it contains DROP TABLE statements for the 4 removed tables and an ALTER for `user.id`.

- [ ] **Step 4: Append cross-schema FK + trigger to the migration**

Add the following at the end of the generated `0001_drop_webauthn_tables.sql`:

```sql
--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_id_auth_users_fk" FOREIGN KEY ("id") REFERENCES auth.users(id) ON DELETE CASCADE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public."user" (id) VALUES (NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
--> statement-breakpoint
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();
```

- [ ] **Step 5: Run migrations**

Make sure `supabase start` is running, then:

```bash
pnpm db:migrate
```

Expected: applies both migrations (0000 + 0001) to the local Supabase Postgres without errors.

- [ ] **Step 6: Commit**

```bash
git add src/lib/db/schema.ts src/lib/db/migrations/
git commit -m "feat: drop WebAuthn tables, add auth.users FK + trigger"
```

---

## Task 7: Wire Next.js middleware

Next.js middleware must live in `src/middleware.ts` and export `middleware` + `config`. Currently the proxy logic lives in `src/proxy.ts` but is never wired up. Fix this with a thin re-export.

**Files:**
- Create: `src/middleware.ts`

- [ ] **Step 1: Create src/middleware.ts**

```typescript
export { proxy as middleware, config } from "./proxy";
```

- [ ] **Step 2: Typecheck**

```bash
pnpm typecheck
```

Expected: no new errors (WebAuthn imports in proxy.ts will still error — that's fine, fixed in Task 8).

- [ ] **Step 3: Commit**

```bash
git add src/middleware.ts
git commit -m "feat: wire src/proxy.ts as Next.js middleware"
```

---

## Task 8: Update src/proxy.ts

Replace the custom session-cookie check with Supabase's `getUser()`.

**Files:**
- Modify: `src/proxy.ts`

- [ ] **Step 1: Replace src/proxy.ts**

```typescript
import { NextResponse, type NextRequest } from "next/server";
import { createMiddlewareClient } from "@/lib/supabase/middleware";

// -- Public route allowlist --------------------------------------------

const PUBLIC_PATHS = [
  "/login",
  "/api/health",
  "/api/auth/login",
  "/api/auth/logout",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-maskable-192.png",
  "/icon-maskable-512.png",
  "/apple-touch-icon.png",
  "/favicon.ico",
  "/robots.txt",
];

const STATIC_PREFIXES = ["/_next/", "/static/"];

function isPublic(pathname: string): boolean {
  if (STATIC_PREFIXES.some((p) => pathname.startsWith(p))) return true;
  return PUBLIC_PATHS.includes(pathname);
}

// -- Security headers --------------------------------------------------

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self' https://api.anthropic.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.headers.set("Content-Security-Policy", CSP);
  return res;
}

// -- Proxy (Next.js middleware) ----------------------------------------

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (isPublic(pathname)) {
    return applySecurityHeaders(NextResponse.next());
  }

  const { supabase, getResponse } = createMiddlewareClient(req);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    if (pathname.startsWith("/api/")) {
      return applySecurityHeaders(
        NextResponse.json({ error: "unauthenticated" }, { status: 401 }),
      );
    }
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("from", pathname);
    return applySecurityHeaders(NextResponse.redirect(url, 303));
  }

  return applySecurityHeaders(getResponse());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
```

- [ ] **Step 2: Typecheck**

```bash
pnpm typecheck
```

Expected: no errors in `src/proxy.ts` or `src/middleware.ts`. Remaining errors are in files not yet updated.

- [ ] **Step 3: Commit**

```bash
git add src/proxy.ts
git commit -m "feat: replace WebAuthn session check with Supabase auth in proxy"
```

---

## Task 9: Replace login API routes with single route

Delete the options+verify pattern. Create a single POST route.

**Files:**
- Delete: `src/app/api/auth/login/options/route.ts`
- Delete: `src/app/api/auth/login/verify/route.ts`
- Delete: `src/app/api/auth/register/options/route.ts`
- Delete: `src/app/api/auth/register/verify/route.ts`
- Delete: `src/app/api/auth/bootstrap/route.ts`
- Create: `src/app/api/auth/login/route.ts`

- [ ] **Step 1: Delete old auth API files**

```bash
rm src/app/api/auth/login/options/route.ts src/app/api/auth/login/verify/route.ts
rmdir src/app/api/auth/login/options src/app/api/auth/login/verify
rm src/app/api/auth/register/options/route.ts src/app/api/auth/register/verify/route.ts
rmdir src/app/api/auth/register/options src/app/api/auth/register/verify
rmdir src/app/api/auth/register
rm src/app/api/auth/bootstrap/route.ts
rmdir src/app/api/auth/bootstrap
```

- [ ] **Step 2: Create src/app/api/auth/login/route.ts**

```typescript
import { NextResponse } from "next/server";
import { z } from "zod";
import { recordAudit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/lib/db/client";

const bodySchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  const json = (await req.json().catch(() => null)) as unknown;
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });

  if (error || !data.user) {
    return NextResponse.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const db = getDb();
  await recordAudit(db, { actor: "user", action: "login.ok", userId: data.user.id });

  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 3: Typecheck**

```bash
pnpm typecheck
```

Expected: no errors in the new route.

- [ ] **Step 4: Commit**

```bash
git add src/app/api/auth/
git commit -m "feat: replace WebAuthn login routes with Supabase email+password route"
```

---

## Task 10: Update logout route

**Files:**
- Modify: `src/app/api/auth/logout/route.ts`

- [ ] **Step 1: Replace src/app/api/auth/logout/route.ts**

```typescript
import { NextResponse } from "next/server";
import { recordAudit } from "@/lib/audit";
import { createClient } from "@/lib/supabase/server";
import { getDb } from "@/lib/db/client";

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
```

- [ ] **Step 2: Typecheck**

```bash
pnpm typecheck
```

- [ ] **Step 3: Commit**

```bash
git add src/app/api/auth/logout/route.ts
git commit -m "feat: update logout route to use Supabase signOut"
```

---

## Task 11: Update login-form.tsx

**Files:**
- Modify: `src/components/login-form.tsx`

- [ ] **Step 1: Replace src/components/login-form.tsx**

```tsx
"use client";

import { useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? "Login failed");
      }
      window.location.href = "/";
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unknown error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>Sign in to boink!</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-4">
          {error ? (
            <Alert variant="destructive">
              <AlertTitle>Sign-in error</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              autoFocus
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
          </div>
          <Button type="submit" disabled={busy} className="w-full">
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
```

- [ ] **Step 2: Typecheck**

```bash
pnpm typecheck
```

- [ ] **Step 3: Commit**

```bash
git add src/components/login-form.tsx
git commit -m "feat: replace passkey login form with email+password form"
```

---

## Task 12: Update home page

**Files:**
- Modify: `src/app/page.tsx`

- [ ] **Step 1: Replace src/app/page.tsx**

```tsx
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
```

- [ ] **Step 2: Typecheck**

```bash
pnpm typecheck
```

Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/app/page.tsx
git commit -m "feat: update home page to use Supabase session check"
```

---

## Task 13: Delete dead files

**Files:**
- Delete all WebAuthn source files and dead tests

- [ ] **Step 1: Delete WebAuthn auth lib**

```bash
rm -rf src/lib/auth/
```

- [ ] **Step 2: Delete enroll page + component**

```bash
rm src/app/enroll/page.tsx
rmdir src/app/enroll
rm src/components/enroll-form.tsx
```

- [ ] **Step 3: Delete old script**

```bash
rm scripts/issue-bootstrap.ts
```

- [ ] **Step 4: Delete dead unit tests**

```bash
rm tests/unit/bootstrap.test.ts
rm tests/unit/challenges.test.ts
rm tests/unit/session.test.ts
```

- [ ] **Step 5: Typecheck — should be clean now**

```bash
pnpm typecheck
```

Expected: 0 errors.

- [ ] **Step 6: Run unit tests — should all pass**

```bash
pnpm test:unit
```

Expected: `audit.test.ts`, `env.test.ts`, `sanity.test.ts` all pass.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "chore: delete WebAuthn auth files, enroll page, and dead unit tests"
```

---

## Task 14: Create seed script

**Files:**
- Create: `scripts/seed-user.ts`

- [ ] **Step 1: Create scripts/seed-user.ts**

```typescript
import { createClient } from "@supabase/supabase-js";

const url = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.SEED_EMAIL;
const password = process.env.SEED_PASSWORD;

if (!url || !serviceRoleKey || !email || !password) {
  console.error(
    "Required env vars: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SEED_EMAIL, SEED_PASSWORD",
  );
  process.exit(1);
}

const supabase = createClient(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const { data, error } = await supabase.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
});

if (error) {
  console.error("Failed to create user:", error.message);
  process.exit(1);
}

console.log(`Created user: ${data.user.id} (${data.user.email})`);
console.log("Profile row created automatically by DB trigger.");
```

- [ ] **Step 2: Commit**

```bash
git add scripts/seed-user.ts
git commit -m "feat: add seed-user script for initial user creation"
```

---

## Task 15: Update .env.example + drizzle.config.ts

**Files:**
- Modify: `.env.example`
- Modify: `drizzle.config.ts`

- [ ] **Step 1: Replace .env.example**

```bash
# Postgres connection string (Supabase local provides this)
DATABASE_URL=postgresql://postgres:postgres@localhost:54322/postgres

# Supabase local (run `supabase status` for actual values)
SUPABASE_URL=http://localhost:54321
SUPABASE_ANON_KEY=<anon key from supabase status>

# Only needed for the seed script — never commit a real value
# SUPABASE_SERVICE_ROLE_KEY=<service_role key from supabase status>

# Advisor cost ceiling (tokens/day)
ADVISOR_DAILY_TOKEN_BUDGET=200000
```

- [ ] **Step 2: Update drizzle.config.ts default fallback URL**

In `drizzle.config.ts`, change the fallback `DATABASE_URL` to match Supabase local:

```typescript
import type { Config } from "drizzle-kit";

export default {
  schema: "./src/lib/db/schema.ts",
  out: "./src/lib/db/migrations",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:54322/postgres",
  },
  strict: true,
  verbose: true,
} satisfies Config;
```

- [ ] **Step 3: Commit**

```bash
git add .env.example drizzle.config.ts
git commit -m "chore: update .env.example and drizzle config for Supabase local"
```

---

## Task 16: Seed user + end-to-end verification

- [ ] **Step 1: Confirm Supabase is running**

```bash
supabase status
```

Expected: shows all services as running.

- [ ] **Step 2: Run seed script**

```bash
SUPABASE_URL=http://localhost:54321 \
  SUPABASE_SERVICE_ROLE_KEY=<service_role key> \
  SEED_EMAIL=hubert@example.com \
  SEED_PASSWORD=localpass123 \
  pnpm tsx scripts/seed-user.ts
```

Expected output:
```
Created user: <uuid> (hubert@example.com)
Profile row created automatically by DB trigger.
```

- [ ] **Step 3: Verify profile row was created**

Connect to local Supabase Postgres and check:

```bash
psql postgresql://postgres:postgres@localhost:54322/postgres \
  -c 'SELECT id, base_currency, locale FROM "user";'
```

Expected: 1 row with the user's UUID, `base_currency = EUR`, `locale = en-IE`.

- [ ] **Step 4: Start the dev server**

```bash
pnpm dev
```

- [ ] **Step 5: Test the full auth flow**

1. Open `http://localhost:3000` — should redirect to `/login`
2. Enter `hubert@example.com` / `localpass123` — should redirect to `/`
3. Home page shows "Phase 0 — you are signed in"
4. Click "Sign out" — should redirect to `/login`
5. Try accessing `http://localhost:3000` again — redirects to `/login`

---

## Task 17: Final typecheck + full test suite

- [ ] **Step 1: Full typecheck**

```bash
pnpm typecheck
```

Expected: 0 errors.

- [ ] **Step 2: Unit tests**

```bash
pnpm test:unit
```

Expected: all 3 test files pass (`audit.test.ts`, `env.test.ts`, `sanity.test.ts`).

- [ ] **Step 3: Lint**

```bash
pnpm lint
```

Expected: 0 errors.

- [ ] **Step 4: Final commit if any lint fixes were needed**

```bash
git add -A
git commit -m "chore: lint fixes after Supabase auth migration"
```
