import { APP_CONFIG } from "@/lib/config";
import { supabase, throwIfError } from "@/lib/supabase";

/**
 * Circle invites: one active 7-day invite per circle carrying a short join
 * code, a public link token, and (in the UI) a QR code for the link. All three
 * resolve to the same server-side row (migration 0004), so revoking an invite
 * disables every way of joining with it.
 */
export interface CircleInvite {
  id: string;
  circleId: string;
  code: string;
  token: string;
  expiresAt: string;
  createdBy?: string | null;
  createdAt?: string | null;
  revokedAt?: string | null;
}

export type InviteStatus = "none" | "active" | "expired" | "revoked";

export interface InvitePreview {
  circleId: string | null;
  circleName: string | null;
  isValid: boolean;
  expiresAt: string | null;
}

export interface JoinedCircle {
  id: string;
  name: string;
  inviteCode: string;
}

function mapInviteRow(row: any): CircleInvite {
  return {
    id: row.id,
    circleId: row.circle_id,
    code: row.code,
    token: row.token,
    expiresAt: row.expires_at,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at ?? null,
    revokedAt: row.revoked_at ?? null,
  };
}

function firstRow(data: any): any | null {
  if (Array.isArray(data)) return data[0] ?? null;
  return data ?? null;
}

export function inviteStatus(invite: CircleInvite | null | undefined): InviteStatus {
  if (!invite) return "none";
  if (invite.revokedAt) return "revoked";
  if (new Date(invite.expiresAt).getTime() <= Date.now()) return "expired";
  return "active";
}

/** Public https link for an invite token (redirect served by Supabase). */
export function buildInviteUrl(token: string): string {
  const base = APP_CONFIG.inviteBaseUrl.replace(/\/+$/, "");
  return base ? `${base}/${encodeURIComponent(token)}` : token;
}

/** In-app deep link for an invite token (safecordon://join/<token>). */
export function buildInviteDeepLink(token: string): string {
  return `safecordon://join/${encodeURIComponent(token)}`;
}

/**
 * Message used when sharing an active invite. Keeps the link as the primary
 * action while still including the manual code as a fallback.
 */
export function buildInviteShareMessage(
  circleName: string | null | undefined,
  invite: Pick<CircleInvite, "token" | "code">
): string {
  const name = circleName?.trim();
  return `Join my SafeCordon circle${name ? ` "${name}"` : ""}: ${buildInviteUrl(invite.token)}\nOr open SafeCordon and enter code ${invite.code}.`;
}

const TOKEN_RE = /^[a-f0-9]{64}$/i;
const CODE_RE = /^[A-Z0-9]{6,8}$/;

export type ParsedInvite =
  | { kind: "token"; token: string }
  | { kind: "code"; code: string };

/**
 * Extract an invite token or code from anything a user might present:
 * a scanned QR payload, a pasted link, a deep link, or a bare token/code.
 * Accepts our https landing URLs, safecordon://join/<token> deep links,
 * raw 64-char hex tokens, and 6-8 char manual codes.
 */
export function parseInviteInput(raw: string): ParsedInvite | null {
  const value = raw.trim();
  if (!value) return null;

  // URLs and deep links: take the last path segment (or ?token=/?code=).
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) || value.includes("/")) {
    try {
      const parsed = new URL(value);
      const queryToken = parsed.searchParams.get("token");
      if (queryToken && TOKEN_RE.test(queryToken)) {
        return { kind: "token", token: queryToken.toLowerCase() };
      }
      const queryCode = parsed.searchParams.get("code");
      if (queryCode && CODE_RE.test(queryCode.toUpperCase())) {
        return { kind: "code", code: queryCode.toUpperCase() };
      }
      const segments = parsed.pathname.split("/").filter(Boolean);
      const last = segments[segments.length - 1] ?? "";
      if (TOKEN_RE.test(last)) return { kind: "token", token: last.toLowerCase() };
      // safecordon://join/<token> parses with the token as hostname on some
      // platforms (no path); fall back to the full string minus the scheme.
      const host = parsed.hostname ?? "";
      if (TOKEN_RE.test(host)) return { kind: "token", token: host.toLowerCase() };
      if (segments.length === 0 && TOKEN_RE.test(value.replace(/^[^:]+:\/\//, ""))) {
        return { kind: "token", token: value.replace(/^[^:]+:\/\//, "").toLowerCase() };
      }
      return null;
    } catch {
      // Not a parseable URL; fall through to bare token/code checks.
    }
  }

  if (TOKEN_RE.test(value)) return { kind: "token", token: value.toLowerCase() };
  const upper = value.toUpperCase();
  if (CODE_RE.test(upper)) return { kind: "code", code: upper };
  return null;
}

/**
 * Any member: latest invite for a circle (may be expired/revoked), or null
 * when none.
 */
export async function getCircleInvite(circleId: string): Promise<CircleInvite | null> {
  const { data, error } = await supabase.rpc("get_circle_invite", {
    p_circle_id: circleId,
  });
  throwIfError(error);
  const row = firstRow(data);
  return row ? mapInviteRow(row) : null;
}

/**
 * Admin only: return the current active invite, or mint a fresh 7-day one when
 * none is active. Never rotates a working invite, so it is safe to call while
 * opening the invite actions.
 */
export async function getOrCreateCircleInvite(circleId: string): Promise<CircleInvite> {
  const { data, error } = await supabase.rpc("get_or_create_circle_invite", {
    p_circle_id: circleId,
  });
  throwIfError(error);
  const row = firstRow(data);
  if (!row) throw new Error("Could not create an invite. Try again.");
  return mapInviteRow(row);
}

/** Admin only: revoke the current invite and mint a fresh 7-day one. */
export async function createCircleInvite(circleId: string): Promise<CircleInvite> {
  const { data, error } = await supabase.rpc("create_circle_invite", {
    p_circle_id: circleId,
  });
  throwIfError(error);
  const row = firstRow(data);
  if (!row) throw new Error("Could not create an invite. Try again.");
  return mapInviteRow(row);
}

/** Admin only: revoke an invite (its code, link, and QR stop working). */
export async function revokeCircleInvite(inviteId: string): Promise<void> {
  const { error } = await supabase.rpc("revoke_circle_invite", {
    p_invite_id: inviteId,
  });
  throwIfError(error);
}

/** Anon-safe preview: circle name + validity only. Never throws on bad tokens. */
export async function previewInviteByToken(token: string): Promise<InvitePreview | null> {
  const { data, error } = await supabase.rpc("preview_circle_invite", {
    p_token: token,
  });
  if (error) return null;
  const row = firstRow(data);
  if (!row) return null;
  return {
    circleId: row.circle_id ?? null,
    circleName: row.circle_name ?? null,
    isValid: !!row.is_valid,
    expiresAt: row.expires_at ?? null,
  };
}

function mapJoinedCircle(row: any): JoinedCircle {
  return {
    id: row.id,
    name: row.name,
    inviteCode: row.invite_code ?? "",
  };
}

/** Join (idempotent) via invite link token. */
export async function joinCircleByToken(token: string): Promise<JoinedCircle> {
  const { data, error } = await supabase.rpc("join_circle_by_invite_token", {
    p_token: token,
  });
  throwIfError(error);
  return mapJoinedCircle(data);
}

/** Join (idempotent) via the short manual code. */
export async function joinCircleByCode(code: string): Promise<JoinedCircle> {
  const { data, error } = await supabase.rpc("join_circle_by_invite_code", {
    p_invite_code: code.trim().toUpperCase(),
  });
  throwIfError(error);
  return mapJoinedCircle(data);
}
