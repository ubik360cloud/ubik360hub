// OAuth for the Claude connector (/api/mcp). Nothing is stored: client ids, codes and
// tokens are small signed JSON blobs. No Next.js imports, so it can be tested on its own.
//
// Keys come from HUB_MCP_SECRET, or are derived from HUB_SESSION_SECRET when that isn't set.
// Changing either cuts every connected Claude off at once (it then has to sign in again).

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SCOPE = "mail";
export const ACCESS_SECONDS = 60 * 60; // 1 hour
export const REFRESH_SECONDS = 90 * 86_400; // 90 days; each refresh starts a new 90 days
const CODE_SECONDS = 5 * 60;

/** Only Claude's own callback pages may receive a code. More can be added in HUB_MCP_REDIRECT_URIS. */
const DEFAULT_REDIRECTS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
];

export function allowedRedirects(): string[] {
  const extra = (process.env.HUB_MCP_REDIRECT_URIS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("https://"));
  return [...DEFAULT_REDIRECTS, ...extra];
}

export function connectorOff(): boolean {
  return process.env.HUB_MCP_OFF === "1";
}

function key(): Buffer {
  const own = process.env.HUB_MCP_SECRET;
  if (own && own.length >= 32) return Buffer.from(own);
  const s = process.env.HUB_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("HUB_SESSION_SECRET is missing or too short.");
  return createHmac("sha256", s).update("ubik360hub.mcp.v1").digest();
}

type Kind = "client" | "code" | "access" | "refresh" | "consent";
const PREFIX: Record<Kind, string> = { client: "hc1", code: "hk1", access: "ha1", refresh: "hr1", consent: "hx1" };

function seal(kind: Kind, payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const head = `${PREFIX[kind]}.${body}`;
  const sig = createHmac("sha256", key()).update(head).digest("base64url");
  return `${head}.${sig}`;
}

function open<T>(kind: Kind, value: string | null | undefined): T | null {
  if (!value || typeof value !== "string" || value.length > 8000) return null;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX[kind]) return null;
  let good: string;
  try {
    good = createHmac("sha256", key()).update(`${parts[0]}.${parts[1]}`).digest("base64url");
  } catch {
    return null;
  }
  if (good.length !== parts[2].length || !timingSafeEqual(Buffer.from(good), Buffer.from(parts[2]))) return null;
  try {
    const data = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as T & { exp?: number };
    if (typeof data.exp === "number" && data.exp * 1000 < Date.now()) return null;
    return data;
  } catch {
    return null;
  }
}

const now = () => Math.floor(Date.now() / 1000);

// ---------- Clients (dynamic registration) ----------

export type Client = { name: string; redirects: string[]; iat: number };

export function registerClient(input: { client_name?: unknown; redirect_uris?: unknown }):
  | { ok: true; clientId: string; client: Client }
  | { ok: false; error: string; description: string } {
  const uris = Array.isArray(input.redirect_uris) ? input.redirect_uris.filter((u) => typeof u === "string") : [];
  if (uris.length === 0) return { ok: false, error: "invalid_redirect_uri", description: "redirect_uris is required." };
  const allowed = allowedRedirects();
  const bad = uris.find((u) => !allowed.includes(u));
  if (bad) return { ok: false, error: "invalid_redirect_uri", description: `This hub only accepts Claude as a client (${bad} isn't allowed).` };
  const name = typeof input.client_name === "string" && input.client_name.trim() ? input.client_name.trim().slice(0, 80) : "Claude";
  const client: Client = { name, redirects: uris.slice(0, 5), iat: now() };
  return { ok: true, clientId: seal("client", client), client };
}

export function readClient(clientId: string | null | undefined): Client | null {
  return open<Client>("client", clientId);
}

// ---------- Authorization codes (PKCE S256 only) ----------

export type AuthRequest = {
  clientId: string;
  redirectUri: string;
  state?: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope?: string;
  resource?: string;
};

/** Checks an authorize request. Errors that can be sent back to the client say so. */
export function checkAuthRequest(p: Partial<AuthRequest> & { responseType?: string }):
  | { ok: true; client: Client; req: AuthRequest }
  | { ok: false; error: string; redirectable: boolean } {
  const client = readClient(p.clientId);
  if (!client) return { ok: false, error: "Unknown client. Remove the connector in Claude and add it again.", redirectable: false };
  if (!p.redirectUri || !client.redirects.includes(p.redirectUri) || !allowedRedirects().includes(p.redirectUri)) {
    return { ok: false, error: "That return address isn't allowed.", redirectable: false };
  }
  if (p.responseType !== "code") return { ok: false, error: "unsupported_response_type", redirectable: true };
  if (!p.codeChallenge || !/^[A-Za-z0-9_-]{43,128}$/.test(p.codeChallenge) || p.codeChallengeMethod !== "S256") {
    return { ok: false, error: "invalid_request", redirectable: true };
  }
  return {
    ok: true,
    client,
    req: {
      clientId: p.clientId!,
      redirectUri: p.redirectUri,
      state: p.state,
      codeChallenge: p.codeChallenge,
      codeChallengeMethod: "S256",
      scope: SCOPE,
      resource: p.resource,
    },
  };
}

type CodeData = { c: string; r: string; ch: string; exp: number; res?: string };

// The consent page carries this token, so its Allow can be told from a post made by another
// site. The hub sends no Referer, and with that policy browsers send "Origin: null" on a form
// post, so the usual same-origin check can't be used here.
const CONSENT_SECONDS = 15 * 60;
const consentBinding = (req: AuthRequest) =>
  createHash("sha256")
    .update([req.clientId, req.redirectUri, req.codeChallenge, req.state ?? ""].join("\n"))
    .digest("base64url");

export function issueConsent(req: AuthRequest): string {
  return seal("consent", { b: consentBinding(req), exp: now() + CONSENT_SECONDS });
}

export function checkConsent(token: string | null | undefined, req: AuthRequest): boolean {
  const data = open<{ b?: string }>("consent", token);
  return !!data && data.b === consentBinding(req);
}

export function issueCode(req: AuthRequest): string {
  return seal("code", {
    c: createHash("sha256").update(req.clientId).digest("base64url"),
    r: req.redirectUri,
    ch: req.codeChallenge,
    exp: now() + CODE_SECONDS,
    res: req.resource,
  } satisfies CodeData);
}

export type TokenSet = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

function tokensFor(clientHash: string): TokenSet {
  const iat = now();
  return {
    access_token: seal("access", { c: clientHash, scope: SCOPE, iat, exp: iat + ACCESS_SECONDS }),
    token_type: "Bearer",
    expires_in: ACCESS_SECONDS,
    refresh_token: seal("refresh", { c: clientHash, iat, exp: iat + REFRESH_SECONDS }),
    scope: SCOPE,
  };
}

export type TokenError = { error: string; error_description: string };

export function exchangeCode(p: {
  code?: string | null;
  clientId?: string | null;
  redirectUri?: string | null;
  codeVerifier?: string | null;
}): TokenSet | TokenError {
  const client = readClient(p.clientId);
  if (!client) return { error: "invalid_client", error_description: "Unknown client." };
  const code = open<CodeData>("code", p.code);
  const clientHash = createHash("sha256").update(p.clientId!).digest("base64url");
  if (!code || code.c !== clientHash) return { error: "invalid_grant", error_description: "The code is wrong or has expired." };
  if (code.r !== p.redirectUri) return { error: "invalid_grant", error_description: "redirect_uri doesn't match." };
  if (!p.codeVerifier || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.codeVerifier)) {
    return { error: "invalid_grant", error_description: "code_verifier is missing or malformed." };
  }
  const challenge = createHash("sha256").update(p.codeVerifier).digest("base64url");
  if (challenge !== code.ch) return { error: "invalid_grant", error_description: "PKCE check failed." };
  return tokensFor(clientHash);
}

export function refresh(p: { refreshToken?: string | null; clientId?: string | null }): TokenSet | TokenError {
  const data = open<{ c: string }>("refresh", p.refreshToken);
  if (!data) return { error: "invalid_grant", error_description: "The refresh token is wrong or has expired." };
  if (p.clientId) {
    if (!readClient(p.clientId)) return { error: "invalid_client", error_description: "Unknown client." };
    if (createHash("sha256").update(p.clientId).digest("base64url") !== data.c) {
      return { error: "invalid_grant", error_description: "Token belongs to another client." };
    }
  }
  return tokensFor(data.c);
}

/** True when the Authorization header carries a live access token for this hub. */
export function checkAccess(header: string | null): boolean {
  if (connectorOff()) return false;
  if (!header?.startsWith("Bearer ")) return false;
  const data = open<{ scope?: string }>("access", header.slice(7).trim());
  return Boolean(data && data.scope === SCOPE);
}
