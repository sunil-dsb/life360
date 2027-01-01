import { APP_CONFIG } from "@/lib/config";
import { requireUserId, supabase, throwIfError } from "@/lib/supabase";
import {
  buildLiveLinkShareUrl,
  DEFAULT_LIVE_LINK_MAX_VIEWERS,
} from "../utils/liveLinkPolicy";

export interface AgeGateStatusDto {
  hasBirthInfo: boolean;
  birthYear: number | null;
  birthMonth: number | null;
  method: string;
  verifiedAt: string | null;
  isAdult: boolean;
}

export interface LiveLinkSummaryDto {
  id: string;
  destinationName: string | null;
  destinationLat: number | null;
  destinationLng: number | null;
  ttlMinutes: number;
  maxViewers: number;
  viewerCount: number;
  lastViewedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface CreatedLiveLinkDto extends LiveLinkSummaryDto {
  token: string;
  shareUrl: string;
}

export interface CreateLiveLinkInput {
  ttlMinutes: number;
  destinationName?: string | null;
  destinationLat?: number | null;
  destinationLng?: number | null;
  maxViewers?: number;
}

function mapAgeStatus(raw: any): AgeGateStatusDto {
  return {
    hasBirthInfo: raw?.hasBirthInfo === true,
    birthYear: typeof raw?.birthYear === "number" ? raw.birthYear : null,
    birthMonth: typeof raw?.birthMonth === "number" ? raw.birthMonth : null,
    method: typeof raw?.method === "string" ? raw.method : "unverified",
    verifiedAt: typeof raw?.verifiedAt === "string" ? raw.verifiedAt : null,
    isAdult: raw?.isAdult === true,
  };
}

function mapLiveLinkSummary(raw: any): LiveLinkSummaryDto {
  return {
    id: String(raw.id),
    destinationName:
      typeof raw.destinationName === "string" ? raw.destinationName : null,
    destinationLat:
      typeof raw.destinationLat === "number" ? raw.destinationLat : null,
    destinationLng:
      typeof raw.destinationLng === "number" ? raw.destinationLng : null,
    ttlMinutes: Number(raw.ttlMinutes ?? 60),
    maxViewers: Number(raw.maxViewers ?? DEFAULT_LIVE_LINK_MAX_VIEWERS),
    viewerCount: Number(raw.viewerCount ?? 0),
    lastViewedAt:
      typeof raw.lastViewedAt === "string" ? raw.lastViewedAt : null,
    expiresAt: String(raw.expiresAt),
    createdAt: String(raw.createdAt),
  };
}

export async function getMyAgeGateStatus(): Promise<AgeGateStatusDto> {
  await requireUserId();
  const { data, error } = await supabase.rpc("get_my_age_gate_status");
  throwIfError(error);
  return mapAgeStatus(data);
}

export async function setMyBirthMonthYear(
  birthYear: number,
  birthMonth: number,
): Promise<AgeGateStatusDto> {
  await requireUserId();
  const { data, error } = await supabase.rpc("set_my_birth_month_year", {
    p_birth_year: birthYear,
    p_birth_month: birthMonth,
  });
  throwIfError(error);
  return mapAgeStatus(data);
}

export async function createLiveLink(
  input: CreateLiveLinkInput,
): Promise<CreatedLiveLinkDto> {
  await requireUserId();
  if (!APP_CONFIG.liveLinkBaseUrl) {
    throw new Error(
      "Live link viewer URL is not configured yet. Set EXPO_PUBLIC_LIVE_LINK_BASE_URL in mobile/.env.",
    );
  }
  const { data, error } = await supabase.rpc("create_live_link", {
    p_ttl_minutes: input.ttlMinutes,
    p_destination_name: input.destinationName ?? null,
    p_destination_lat: input.destinationLat ?? null,
    p_destination_lng: input.destinationLng ?? null,
    p_max_viewers: input.maxViewers ?? DEFAULT_LIVE_LINK_MAX_VIEWERS,
  });
  throwIfError(error);

  const summary = mapLiveLinkSummary(data);
  const token = String((data as any)?.token ?? "");
  const shareUrl = buildLiveLinkShareUrl(APP_CONFIG.liveLinkBaseUrl, token);

  return {
    ...summary,
    token,
    shareUrl,
  };
}

export async function listMyLiveLinks(): Promise<LiveLinkSummaryDto[]> {
  await requireUserId();
  const { data, error } = await supabase.rpc("list_my_live_links");
  throwIfError(error);
  return (Array.isArray(data) ? data : []).map(mapLiveLinkSummary);
}

export async function revokeLiveLink(linkId: string): Promise<boolean> {
  await requireUserId();
  const { data, error } = await supabase.rpc("revoke_live_link", {
    p_link_id: linkId,
  });
  throwIfError(error);
  return data === true;
}
