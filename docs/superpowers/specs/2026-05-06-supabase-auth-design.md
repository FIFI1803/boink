# Supabase Auth Migration Design

**Date:** 2026-05-06  
**Status:** Approved  
**Scope:** Replace passkey/WebAuthn auth with Supabase email+password auth (local dev)

---

## Decision Summary

| Decision | Choice |
|---|---|
| DB strategy | Full Supabase — single Postgres, Drizzle manages `public` schema |
| Auth method | Email + password (`signInWithPassword`) |
| User creation | Seed script; sign-up disabled in Supabase config |
| Session management | Supabase `@supabase/ssr` JWT cookies, no custom session table |

---

## What Gets Deleted

### Packages
- `@simplewebauthn/browser`
- `@simplewebauthn/server`

### Source files
- `src/lib/auth/webauthn.ts`
- `src/lib/auth/challenges.ts`
- `src/lib/auth/bootstrap.ts`
- `src/lib/auth/cookies.ts`
- `src/lib/auth/session.ts`
- `src/app/enroll/page.tsx`
- `src/components/enroll-form.tsx`
- `src/app/api/auth/bootstrap/route.ts`
- `src/app/api/auth/register/options/route.ts`
- `src/app/api/auth/register/verify/route.ts`
- `src/app/api/auth/login/options/route.ts`
- `src/app/api/auth/login/verify/route.ts`
- `scripts/issue-bootstrap.ts`

### Test files deleted
- `tests/unit/bootstrap.test.ts`
- `tests/unit/challenges.test.ts`
- `tests/unit/session.test.ts`

### DB tables (via Drizzle migration)
- `passkey_credential`
- `session`
- `challenge`
- `bootstrap_token`

### Env vars
- `RP_ID`, `RP_NAME`, `ORIGIN`
- `SESSION_COOKIE_NAME`, `ENROLLMENT_COOKIE_NAME`

---

## Supabase Local Setup

Run once per dev machine:

```bash
supabase init          # adds supabase/ directory
supabase start         # spins up local stack
```

Local services:
- Postgres: `localhost:54322`
- Auth API: `localhost:54321`
- Studio: `localhost:54323`

`DATABASE_URL` in `.env` points at local Supabase Postgres (`postgresql://postgres:postgres@localhost:54322/postgres`).

---

## DB Schema Changes

### `public.user` table
- `id` column type stays `uuid` but now references `auth.users(id)` via a raw SQL cross-schema FK constraint added in the Drizzle migration.
- All other profile columns unchanged.

### Trigger
A Postgres function + `AFTER INSERT ON auth.users` trigger auto-creates the `public.user` profile row with default values whenever Supabase creates an auth user. Defined in the Drizzle migration file (not a separate Supabase migration).

```sql
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger AS $$
BEGIN
  INSERT INTO public.user (id) VALUES (NEW.id);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE PROCEDURE public.handle_new_user();
```

### Drizzle schema changes
- Remove: `passkeyCredential`, `session`, `challenge`, `bootstrapToken` table definitions
- Remove: `riskToleranceEnum` stays (still used by `user` table), `auditActorEnum` stays
- `user.id`: change `defaultRandom()` to no default (value comes from `auth.users`)

---

## New Files

### `src/lib/supabase/server.ts`
`createServerClient` helper using `@supabase/ssr` with Next.js `cookies()` store. Read+write access. Used in Server Components and Route Handlers.

### `src/lib/supabase/middleware.ts`
Same client but wired for cookie mutation in the proxy. Handles automatic JWT refresh on every request edge pass.

### `scripts/seed-user.ts`
Reads `SEED_EMAIL` + `SEED_PASSWORD` from env, calls `supabase.auth.admin.createUser()` via the service role key. Run once on fresh local setup. The trigger creates the `public.user` profile row automatically.

---

## Updated Files

### `src/proxy.ts`
- Remove custom session-cookie name lookup
- Add Supabase middleware client call: `supabase.auth.getUser()` to validate session
- Update `PUBLIC_PATHS`: remove `/enroll`, all WebAuthn paths; add `/api/auth/login`
- Security headers block unchanged

### `src/app/api/auth/login/route.ts` (replaces options+verify split)
- POST `{ email, password }`
- Calls `supabase.auth.signInWithPassword()`
- Supabase sets `sb-*` JWT cookies via `@supabase/ssr`
- Returns 200 on success, 401 on bad credentials

### `src/app/api/auth/logout/route.ts`
- POST (no body needed)
- Calls `supabase.auth.signOut()`
- Cookies cleared automatically by `@supabase/ssr`

### `src/components/login-form.tsx`
- Replace WebAuthn ceremony logic with plain email + password form
- POST to `/api/auth/login`, redirect to `/` on success

### `src/app/page.tsx`
- Replace `readSession(db, sid)` with `supabase.auth.getUser()`
- Redirect to `/login` if no user

### `src/env.ts`
- Remove: `RP_ID`, `RP_NAME`, `ORIGIN`, `SESSION_COOKIE_NAME`, `ENROLLMENT_COOKIE_NAME`
- Add: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`

### `.env.example`
- Remove WebAuthn vars
- Add Supabase local defaults

---

## Env Vars

| Var | Local value | Purpose |
|---|---|---|
| `SUPABASE_URL` | `http://localhost:54321` | Supabase API URL |
| `SUPABASE_ANON_KEY` | output of `supabase status` | Public anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | output of `supabase status` | Admin key (seed script only) |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:54322/postgres` | Drizzle connection |

---

## What Stays Unchanged

- Drizzle ORM + `getDb()` client
- `public.user` profile columns
- `public.audit_log` table
- `drizzle.config.ts`
- Health API (`/api/health`)
- Security headers in proxy
- All CI workflows (lint, typecheck, unit, e2e)
- Dockerfile structure

---

## Local Dev Workflow (after migration)

```bash
supabase start                          # start local Supabase
pnpm db:migrate                         # run Drizzle migrations
SEED_EMAIL=you@example.com \
  SEED_PASSWORD=localpass \
  pnpm tsx scripts/seed-user.ts         # create the one user
pnpm dev                                # start Next.js
```
