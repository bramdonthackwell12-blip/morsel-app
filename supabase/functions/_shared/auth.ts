// Shared helpers for Edge Functions that check their own tokens.
// Tokens live hashed in public.api_tokens, which only the service role can read.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

// Supabase gives both to every function. It's retiring the service role key in 2027.
function secretKey(): string {
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
  return keys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
}

export function db(): SupabaseClient {
  return createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), { auth: { persistSession: false } });
}

export function json(status: number, body: unknown, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function bearer(req: Request): string | null {
  const header = req.headers.get("Authorization") ?? "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : null;
}

export async function tokenMatches(name: string, candidate: string | null): Promise<boolean> {
  if (!candidate) return false;
  const { data, error } = await db()
    .from("api_tokens")
    .select("token_sha256, expires_at")
    .eq("name", name)
    .maybeSingle();
  if (error) throw new Error(`token lookup failed: ${error.message}`);
  if (!data) return false;
  if (data.expires_at && new Date(data.expires_at) < new Date()) return false;
  return data.token_sha256 === await sha256Hex(candidate);
}

// A run token is valid only for its own run, and only until it expires.
export async function runIdFromToken(candidate: string | null): Promise<string | null> {
  if (!candidate) return null;
  const { data, error } = await db()
    .from("api_tokens")
    .select("name, expires_at")
    .eq("token_sha256", await sha256Hex(candidate))
    .like("name", "run:%")
    .maybeSingle();
  if (error) throw new Error(`token lookup failed: ${error.message}`);
  if (!data) return null;
  if (data.expires_at && new Date(data.expires_at) < new Date()) return null;
  return data.name.slice("run:".length);
}
