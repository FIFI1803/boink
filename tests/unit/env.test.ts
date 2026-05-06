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
