import { getCurrentUserId, requireUserId, supabase, throwIfError } from "@/lib/supabase";

export interface CircleMemberDto {
  userId: string;
  role: "admin" | "member";
  joinedAt: string;
  displayName?: string | null;
  avatarUrl?: string | null;
  lastLat?: number | null;
  lastLng?: number | null;
  batteryLevel?: number | null;
  isCharging?: boolean;
  lastSeenAt?: string | null;
}

export interface CirclePlaceDto {
  id: string;
  circleId: string;
  name: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  createdBy?: string | null;
  createdAt?: string;
}

export interface CircleDto {
  id: string;
  name: string;
  inviteCode: string;
  createdBy?: string;
  createdAt?: string;
  members: CircleMemberDto[];
  places: CirclePlaceDto[];
  callerRole?: "admin" | "member" | null;
}

export async function getMyCircles(): Promise<{ id: string; name: string; inviteCode: string }[]> {
  const userId = await getCurrentUserId();
  if (!userId) return [];

  const { data: memberships, error: membershipError } = await supabase
    .from("circle_members")
    .select("circle_id, joined_at")
    .eq("user_id", userId)
    .order("joined_at", { ascending: true });
  throwIfError(membershipError);

  const circleIds = (memberships ?? []).map((m: any) => m.circle_id as string);
  if (circleIds.length === 0) return [];

  const { data: circles, error } = await supabase
    .from("circles")
    .select("id, name, invite_code")
    .in("id", circleIds);
  throwIfError(error);

  const byId = new Map((circles ?? []).map((c: any) => [c.id, c]));
  return circleIds
    .filter((id) => byId.has(id))
    .map((id) => {
      const c: any = byId.get(id);
      return { id: c.id, name: c.name, inviteCode: c.invite_code };
    });
}

export async function getCircle(circleId: string): Promise<CircleDto> {
  const userId = await getCurrentUserId();

  const [{ data: circle, error: circleError }, { data: memberships, error: memberError }, { data: places, error: placeError }] =
    await Promise.all([
      supabase.from("circles").select("*").eq("id", circleId).maybeSingle(),
      supabase
        .from("circle_members")
        .select("circle_id, user_id, role, joined_at")
        .eq("circle_id", circleId)
        .order("joined_at", { ascending: true }),
      supabase.from("places").select("*").eq("circle_id", circleId).order("created_at", { ascending: true }),
    ]);

  throwIfError(circleError);
  throwIfError(memberError);
  throwIfError(placeError);
  if (!circle) throw new Error("Circle not found");

  const userIds = (memberships ?? []).map((m: any) => m.user_id as string);
  const [{ data: profiles }, { data: liveRows }] =
    userIds.length > 0
      ? await Promise.all([
          supabase.from("profiles").select("id, display_name, avatar_url").in("id", userIds),
          supabase.from("live_locations").select("*").in("user_id", userIds),
        ])
      : [{ data: [] }, { data: [] }];

  const profileById = new Map((profiles ?? []).map((p: any) => [p.id, p]));
  const liveByUserId = new Map((liveRows ?? []).map((l: any) => [l.user_id, l]));

  const members: CircleMemberDto[] = (memberships ?? []).map((m: any) => {
    const profile: any = profileById.get(m.user_id);
    const live: any = liveByUserId.get(m.user_id);
    return {
      userId: m.user_id,
      role: m.role === "admin" ? "admin" : "member",
      joinedAt: m.joined_at,
      displayName: profile?.display_name ?? null,
      avatarUrl: profile?.avatar_url ?? null,
      lastLat: live?.lat ?? null,
      lastLng: live?.lng ?? null,
      batteryLevel: live?.battery_level ?? null,
      isCharging: live?.is_charging ?? false,
      lastSeenAt: live?.updated_at ?? live?.recorded_at ?? null,
    };
  });

  const caller = userId ? members.find((m) => m.userId === userId) : undefined;

  return {
    id: (circle as any).id,
    name: (circle as any).name,
    inviteCode: (circle as any).invite_code,
    createdBy: (circle as any).created_by,
    createdAt: (circle as any).created_at,
    members,
    places: (places ?? []).map((p: any) => ({
      id: p.id,
      circleId: p.circle_id,
      name: p.name,
      lat: Number(p.lat),
      lng: Number(p.lng),
      radiusMeters: p.radius_meters,
      createdBy: p.created_by ?? null,
      createdAt: p.created_at,
    })),
    callerRole: caller?.role ?? null,
  };
}

export async function renameCircle(circleId: string, name: string) {
  await requireUserId();
  const { error } = await supabase
    .from("circles")
    .update({ name: name.trim() })
    .eq("id", circleId);
  throwIfError(error);
}

export async function setMemberRole(
  circleId: string,
  targetUserId: string,
  role: "admin" | "member"
) {
  const { error } = await supabase.rpc("set_circle_member_role", {
    p_circle_id: circleId,
    p_user_id: targetUserId,
    p_role: role,
  });
  throwIfError(error);
}

export async function removeMember(circleId: string, targetUserId: string) {
  const { error } = await supabase.rpc("remove_circle_member", {
    p_circle_id: circleId,
    p_user_id: targetUserId,
  });
  throwIfError(error);
}

export async function leaveCircle(circleId: string) {
  const { error } = await supabase.rpc("leave_circle", { p_circle_id: circleId });
  throwIfError(error);
}
