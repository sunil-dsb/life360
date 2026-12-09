import "dotenv/config";

import http from "http";
import express from "express";
import cors from "cors";
import compression from "compression";
import { db, devices, circles, circleMembers, places, placeStates, locationHistory } from "./db/client";
import { eq, and, desc, sql, ne, inArray } from "drizzle-orm";
import { getDevicePresence } from "./presence";

const app = express();
const PORT = process.env.PORT || 3000;

// CORS at app level so /health (and any future non-/api route) is reachable
// from the mobile app / web. JSON body parsing + compression stay /api-only.
app.use(cors());
app.use("/api", compression());
app.use("/api", express.json());

// ============================================================
// SSE Connection Store (in-memory, single-process MVP)
// Map<circleId, Set<Response>>
// ============================================================
const sseConnections = new Map<string, Set<http.ServerResponse>>();
const sseConnectionDeviceId = new WeakMap<http.ServerResponse, string | undefined>();

function addSseConnection(circleId: string, res: http.ServerResponse, deviceId?: string) {
  if (!sseConnections.has(circleId)) {
    sseConnections.set(circleId, new Set());
  }
  sseConnections.get(circleId)!.add(res);
  if (deviceId) sseConnectionDeviceId.set(res, deviceId);
}

function removeSseConnection(circleId: string, res: http.ServerResponse) {
  sseConnections.get(circleId)?.delete(res);
  if (sseConnections.get(circleId)?.size === 0) {
    sseConnections.delete(circleId);
  }
}

function broadcastToCircle(
  circleId: string,
  data: unknown,
  opts?: { excludeDeviceId?: string },
) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  const connections = sseConnections.get(circleId);
  if (!connections) return;

  connections.forEach((res) => {
    try {
      if (res.writableEnded) {
        connections.delete(res);
        return;
      }
      // Never send a broadcast back to the connection that triggered it
      // (e.g. an SOS sender should not alert themself).
      if (opts?.excludeDeviceId && sseConnectionDeviceId.get(res) === opts.excludeDeviceId) {
        return;
      }
      res.write(payload);
    } catch (err) {
      // Connection likely dead; remove it
      connections.delete(res);
    }
  });

  if (connections.size === 0) {
    sseConnections.delete(circleId);
  }
}

// Heartbeat: send `: ping\n\n` every 25 seconds to all SSE connections
setInterval(() => {
  const heartbeat = ": ping\n\n";
  sseConnections.forEach((connections, circleId) => {
    connections.forEach((res) => {
      try {
        if (res.writableEnded) {
          connections.delete(res);
          return;
        }
        res.write(heartbeat);
      } catch (err) {
        connections.delete(res);
      }
    });
    if (connections.size === 0) {
      sseConnections.delete(circleId);
    }
  });
}, 25 * 1000);

// ============================================================
// Expo Push API Client
// ============================================================
const EXPO_PUSH_API_URL = "https://exp.host/--/api/v2/push/send";

async function sendExpoPushNotification(
  pushToken: string,
  title: string,
  body: string,
  data?: Record<string, unknown>
) {
  try {
    const response = await fetch(EXPO_PUSH_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
      },
      body: JSON.stringify({
        to: pushToken,
        title,
        body,
        data: data || {},
        sound: "default",
        priority: "high",
      }),
    });

    const result = await response.json();
    if (!response.ok) {
      console.error("Expo Push API error:", result);
      return { success: false, error: result };
    }
    return { success: true, result };
  } catch (error) {
    console.error("Expo Push API exception:", error);
    return { success: false, error };
  }
}

async function sendPushToDevices(
  deviceIds: string[],
  title: string,
  body: string,
  data?: Record<string, unknown>
) {
  if (deviceIds.length === 0) return;

  const devicesWithTokens = await db
    .select({ id: devices.id, pushToken: devices.pushToken })
    .from(devices)
    .where(inArray(devices.id, deviceIds));

  await Promise.all(
    devicesWithTokens
      .filter((d) => d.pushToken)
      .map((d) => sendExpoPushNotification(d.pushToken!, title, body, data))
  );
}

// ============================================================
// Health check — verifies the DB is reachable, not just the process.
// ============================================================
app.get("/health", async (_req, res) => {
  try {
    await db.execute(sql`SELECT 1`);
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "error" });
  }
});

// ============================================================
// Devices API
// ============================================================
app.post("/api/devices/register", async (req, res) => {
  try {
    const { deviceId, displayName, pushToken } = req.body;

    if (!deviceId || !displayName) {
      return res.status(400).json({ error: "deviceId and displayName are required" });
    }

    const existing = await db
      .select()
      .from(devices)
      .where(eq(devices.id, deviceId))
      .limit(1);

    if (existing.length > 0) {
      const [updated] = await db
        .update(devices)
        .set({
          displayName,
          pushToken: pushToken ?? existing[0].pushToken,
        })
        .where(eq(devices.id, deviceId))
        .returning();
      return res.json(updated);
    }

    const [created] = await db
      .insert(devices)
      .values({ id: deviceId, displayName, pushToken })
      .returning();

    return res.status(201).json(created);
  } catch (error) {
    console.error("Register device error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.put("/api/devices/:deviceId/push-token", async (req, res) => {
  try {
    const { deviceId } = req.params;
    const { pushToken } = req.body;

    if (!pushToken) {
      return res.status(400).json({ error: "pushToken is required" });
    }

    const [updated] = await db
      .update(devices)
      .set({ pushToken })
      .where(eq(devices.id, deviceId))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: "Device not found" });
    }

    return res.json(updated);
  } catch (error) {
    console.error("Push token sync error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================================
// Circles API
// ============================================================
app.post("/api/circles", async (req, res) => {
  try {
    const { name, createdBy } = req.body;

    if (!name || !createdBy) {
      return res.status(400).json({ error: "name and createdBy are required" });
    }

    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let inviteCode: string;
    let attempts = 0;
    do {
      inviteCode = Array.from({ length: 6 }, () =>
        chars[Math.floor(Math.random() * chars.length)]
      ).join("");
      attempts++;
      if (attempts > 10) {
        return res.status(500).json({ error: "Failed to generate unique invite code" });
      }
    } while (
      await db
        .select()
        .from(circles)
        .where(eq(circles.inviteCode, inviteCode))
        .then((rows) => rows.length > 0)
    );

    const [circle] = await db
      .insert(circles)
      .values({ name, inviteCode, createdBy })
      .returning();

    await db.insert(circleMembers).values({ circleId: circle.id, deviceId: createdBy, role: "admin" });

    return res.status(201).json({ ...circle, members: [{ deviceId: createdBy }] });
  } catch (error) {
    console.error("Create circle error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.post("/api/circles/join", async (req, res) => {
  try {
    const { deviceId, inviteCode } = req.body;

    if (!deviceId || !inviteCode) {
      return res.status(400).json({ error: "deviceId and inviteCode are required" });
    }

    const [circle] = await db
      .select()
      .from(circles)
      .where(eq(circles.inviteCode, inviteCode))
      .limit(1);

    if (!circle) {
      return res.status(404).json({ error: "Invalid invite code" });
    }

    const existing = await db
      .select()
      .from(circleMembers)
      .where(
        and(eq(circleMembers.circleId, circle.id), eq(circleMembers.deviceId, deviceId))
      )
      .limit(1);

    if (existing.length > 0) {
      return res.json({ circle, message: "Already a member" });
    }

    await db.insert(circleMembers).values({ circleId: circle.id, deviceId });

    return res.json({ circle, message: "Joined circle" });
  } catch (error) {
    console.error("Join circle error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// Role-based circle management
// ---------------------------------------------------------------------------

/** Returns true if deviceId is an admin of the circle. */
async function isCircleAdmin(circleId: string, deviceId: string): Promise<boolean> {
  const [row] = await db
    .select({ role: circleMembers.role })
    .from(circleMembers)
    .where(
      and(eq(circleMembers.circleId, circleId), eq(circleMembers.deviceId, deviceId))
    )
    .limit(1);
  return row?.role === "admin";
}

/** Admin count for a circle (used to guarantee at least one admin remains). */
async function adminCount(circleId: string): Promise<number> {
  const rows = await db
    .select({ role: circleMembers.role })
    .from(circleMembers)
    .where(and(eq(circleMembers.circleId, circleId), eq(circleMembers.role, "admin")));
  return rows.length;
}

// Rename circle — admin only
app.patch("/api/circles/:circleId", async (req, res) => {
  try {
    const { circleId } = req.params;
    const { name, deviceId } = req.body;

    if (!name || !deviceId) {
      return res.status(400).json({ error: "name and deviceId are required" });
    }

    if (!(await isCircleAdmin(circleId, deviceId))) {
      return res.status(403).json({ error: "Admin only" });
    }

    const [updated] = await db
      .update(circles)
      .set({ name })
      .where(eq(circles.id, circleId))
      .returning();

    if (!updated) {
      return res.status(404).json({ error: "Circle not found" });
    }

    broadcastToCircle(circleId, {
      type: "circle_updated",
      circleId,
      name: updated.name,
    });

    return res.json({ ...updated, callerRole: "admin" });
  } catch (error) {
    console.error("Rename circle error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Change a member's role — admin only, cannot demote the last admin
app.post("/api/circles/:circleId/members/:deviceId/role", async (req, res) => {
  try {
    const { circleId, deviceId: targetDeviceId } = req.params;
    const { actorDeviceId, role } = req.body;

    if (!actorDeviceId || !role) {
      return res.status(400).json({ error: "actorDeviceId and role are required" });
    }
    if (role !== "admin" && role !== "member") {
      return res.status(400).json({ error: "role must be 'admin' or 'member'" });
    }

    if (!(await isCircleAdmin(circleId, actorDeviceId))) {
      return res.status(403).json({ error: "Admin only" });
    }

    const [target] = await db
      .select({ role: circleMembers.role })
      .from(circleMembers)
      .where(
        and(
          eq(circleMembers.circleId, circleId),
          eq(circleMembers.deviceId, targetDeviceId)
        )
      )
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: "Member not found in circle" });
    }

    // Cannot demote the last admin.
    if (role === "member" && target.role === "admin") {
      const admins = await adminCount(circleId);
      if (admins <= 1) {
        return res
          .status(400)
          .json({ error: "Cannot demote the last admin" });
      }
    }

    await db
      .update(circleMembers)
      .set({ role })
      .where(
        and(
          eq(circleMembers.circleId, circleId),
          eq(circleMembers.deviceId, targetDeviceId)
        )
      );

    broadcastToCircle(circleId, {
      type: "member_updated",
      circleId,
      deviceId: targetDeviceId,
      role,
    });

    invalidateCirclePresence(circleId);

    return res.json({ callerRole: "admin" });
  } catch (error) {
    console.error("Change role error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Remove a member — admin may remove anyone; a member may remove themselves.
// Cannot remove the last admin.
app.delete("/api/circles/:circleId/members/:deviceId", async (req, res) => {
  try {
    const { circleId, deviceId: targetDeviceId } = req.params;
    const { actorDeviceId } = req.body;

    if (!actorDeviceId) {
      return res.status(400).json({ error: "actorDeviceId is required" });
    }

    const isAdmin = await isCircleAdmin(circleId, actorDeviceId);
    const isSelf = actorDeviceId === targetDeviceId;

    if (!isAdmin && !isSelf) {
      return res.status(403).json({ error: "Not allowed" });
    }

    // Cannot remove the last admin.
    const [target] = await db
      .select({ role: circleMembers.role })
      .from(circleMembers)
      .where(
        and(
          eq(circleMembers.circleId, circleId),
          eq(circleMembers.deviceId, targetDeviceId)
        )
      )
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: "Member not found in circle" });
    }

    if (target.role === "admin" && !isAdmin) {
      return res.status(403).json({ error: "Only an admin can remove an admin" });
    }

    if (target.role === "admin") {
      const admins = await adminCount(circleId);
      if (admins <= 1) {
        return res.status(400).json({ error: "Cannot remove the last admin" });
      }
    }

    await db
      .delete(circleMembers)
      .where(
        and(
          eq(circleMembers.circleId, circleId),
          eq(circleMembers.deviceId, targetDeviceId)
        )
      );

    broadcastToCircle(circleId, {
      type: "member_removed",
      circleId,
      deviceId: targetDeviceId,
    });

    invalidateCirclePresence(circleId);

    return res.json({ callerRole: isAdmin ? "admin" : null });
  } catch (error) {
    console.error("Remove member error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Leave a circle — any member can leave (downgrades self). Last admin is auto-promoted.
app.post("/api/circles/:circleId/leave", async (req, res) => {
  try {
    const { circleId } = req.params;
    const { deviceId } = req.body;

    if (!deviceId) {
      return res.status(400).json({ error: "deviceId is required" });
    }

    const [target] = await db
      .select({ role: circleMembers.role })
      .from(circleMembers)
      .where(
        and(
          eq(circleMembers.circleId, circleId),
          eq(circleMembers.deviceId, deviceId)
        )
      )
      .limit(1);

    if (!target) {
      return res.status(404).json({ error: "Member not found in circle" });
    }

    // If the leaving member is the last admin, promote someone else first.
    if (target.role === "admin") {
      const admins = await adminCount(circleId);
      if (admins <= 1) {
        const [successor] = await db
          .select({ deviceId: circleMembers.deviceId })
          .from(circleMembers)
          .where(
            and(
              eq(circleMembers.circleId, circleId),
              ne(circleMembers.deviceId, deviceId)
            )
          )
          .limit(1);
        if (successor) {
          await db
            .update(circleMembers)
            .set({ role: "admin" })
            .where(
              and(
                eq(circleMembers.circleId, circleId),
                eq(circleMembers.deviceId, successor.deviceId)
              )
            );
          broadcastToCircle(circleId, {
            type: "member_updated",
            circleId,
            deviceId: successor.deviceId,
            role: "admin",
          });
        }
      }
    }

    await db
      .delete(circleMembers)
      .where(
        and(
          eq(circleMembers.circleId, circleId),
          eq(circleMembers.deviceId, deviceId)
        )
      );

    broadcastToCircle(circleId, {
      type: "member_removed",
      circleId,
      deviceId,
    });

    invalidateCirclePresence(circleId);

    return res.json({ ok: true });
  } catch (error) {
    console.error("Leave circle error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Get circle details with members and places
app.get("/api/circles/:circleId", async (req, res) => {
  try {
    const { circleId } = req.params;
    const { deviceId: callerDeviceId } = req.query;

    const [circle] = await db.select().from(circles).where(eq(circles.id, circleId)).limit(1);
    if (!circle) {
      return res.status(404).json({ error: "Circle not found" });
    }

    const members = await db
      .select({
        deviceId: circleMembers.deviceId,
        role: circleMembers.role,
        joinedAt: circleMembers.joinedAt,
        displayName: devices.displayName,
        lastLat: devices.lastLat,
        lastLng: devices.lastLng,
        batteryLevel: devices.batteryLevel,
        isCharging: devices.isCharging,
        lastSeenAt: devices.lastSeenAt,
      })
      .from(circleMembers)
      .leftJoin(devices, eq(circleMembers.deviceId, devices.id))
      .where(eq(circleMembers.circleId, circleId));

    const circlePlaces = await db.select().from(places).where(eq(places.circleId, circleId));

    const response: any = { ...circle, members, places: circlePlaces };
    if (callerDeviceId) {
      const [caller] = await db
        .select({ role: circleMembers.role })
        .from(circleMembers)
        .where(
          and(
            eq(circleMembers.circleId, circleId),
            eq(circleMembers.deviceId, String(callerDeviceId))
          )
        )
        .limit(1);
      response.callerRole = caller?.role ?? null;
    }

    return res.json(response);
  } catch (error) {
    console.error("Get circle error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================================
// Places API
// ============================================================
app.post("/api/circles/:circleId/places", async (req, res) => {
  try {
    const { circleId } = req.params;
    const { name, lat, lng, radiusMeters } = req.body;

    if (!name || lat === undefined || lng === undefined) {
      return res.status(400).json({ error: "name, lat, and lng are required" });
    }

    const [circle] = await db.select().from(circles).where(eq(circles.id, circleId)).limit(1);
    if (!circle) {
      return res.status(404).json({ error: "Circle not found" });
    }

    const [place] = await db
      .insert(places)
      .values({
        circleId,
        name,
        lat: parseFloat(lat),
        lng: parseFloat(lng),
        radiusMeters: radiusMeters ?? 150,
      })
      .returning();

    return res.status(201).json(place);
  } catch (error) {
    console.error("Create place error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.delete("/api/places/:placeId", async (req, res) => {
  try {
    const { placeId } = req.params;
    const { deviceId: actorDeviceId } = req.body;

    if (!actorDeviceId) {
      return res.status(400).json({ error: "deviceId is required" });
    }

    const [place] = await db.select().from(places).where(eq(places.id, placeId)).limit(1);
    if (!place) {
      return res.status(404).json({ error: "Place not found" });
    }

    // Only a circle admin may delete a place (place creator is not tracked in MVP).
    if (!(await isCircleAdmin(place.circleId, actorDeviceId))) {
      return res.status(403).json({ error: "Admin only" });
    }

    await db.delete(placeStates).where(eq(placeStates.placeId, placeId));

    const [deleted] = await db.delete(places).where(eq(places.id, placeId)).returning();

    if (!deleted) {
      return res.status(404).json({ error: "Place not found" });
    }

    broadcastToCircle(place.circleId, {
      type: "place_removed",
      circleId: place.circleId,
      placeId,
    });

    return res.json({ message: "Place deleted" });
  } catch (error) {
    console.error("Delete place error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================================
// Haversine distance in meters
// ============================================================
function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// ============================================================
// Locations Batch — bulk insert, update device, geofencing, SSE broadcast
// ============================================================
app.post("/api/locations/batch", async (req, res) => {
  try {
    const { deviceId, points } = req.body;

    if (!deviceId || !Array.isArray(points) || points.length === 0) {
      return res.status(400).json({ error: "deviceId and points array are required" });
    }

    // 1. Bulk-insert points into locationHistory (order by recordedAt so the
    //    "latest" below is truly the newest point, not the last array item).
    const ordered = [...points].sort(
      (a, b) =>
        new Date(a.recordedAt ?? 0).getTime() - new Date(b.recordedAt ?? 0).getTime()
    );
    await db.insert(locationHistory).values(
      ordered.map((p) => ({
        deviceId,
        lat: p.lat,
        lng: p.lng,
        batteryLevel: p.batteryLevel ?? null,
        recordedAt: p.recordedAt ? new Date(p.recordedAt) : new Date(),
      }))
    );

    // 2. Update devices with the newest point; lastSeenAt reflects when it was
    //    actually recorded, not when the batch arrived.
    const latest = ordered[ordered.length - 1];
    await db
      .update(devices)
      .set({
        lastLat: latest.lat,
        lastLng: latest.lng,
        batteryLevel: latest.batteryLevel ?? null,
        isCharging: latest.isCharging ?? false,
        lastSeenAt: latest.recordedAt ? new Date(latest.recordedAt) : new Date(),
      })
      .where(eq(devices.id, deviceId));

    // 3. Server-side geofencing using the latest point
    const userPlaces = await db
      .select({
        placeId: places.id,
        circleId: places.circleId,
        name: places.name,
        lat: places.lat,
        lng: places.lng,
        radiusMeters: places.radiusMeters,
      })
      .from(places)
      .innerJoin(circleMembers, eq(circleMembers.circleId, places.circleId))
      .where(eq(circleMembers.deviceId, deviceId));

    const now = new Date();
    const COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes

    for (const place of userPlaces) {
      const distance = haversineMeters(latest.lat, latest.lng, place.lat, place.lng);
      const isInside = distance <= place.radiusMeters;

      const [existingState] = await db
        .select()
        .from(placeStates)
        .where(
          and(eq(placeStates.deviceId, deviceId), eq(placeStates.placeId, place.placeId))
        )
        .limit(1);

      const stateFlips =
        !existingState ||
        existingState.isInside !== isInside ||
        now.getTime() - new Date(existingState.lastTransitionAt).getTime() > COOLDOWN_MS;

      if (stateFlips) {
        if (existingState) {
          await db
            .update(placeStates)
            .set({ isInside, lastTransitionAt: now })
            .where(
              and(
                eq(placeStates.deviceId, deviceId),
                eq(placeStates.placeId, place.placeId)
              )
            );
        } else {
          await db.insert(placeStates).values({
            deviceId,
            placeId: place.placeId,
            isInside,
            lastTransitionAt: now,
          });
        }

        // Send geofence push notification to circle members
        const [device] = await db
          .select({ displayName: devices.displayName })
          .from(devices)
          .where(eq(devices.id, deviceId))
          .limit(1);

        const circleMembersList = await db
          .select({ deviceId: circleMembers.deviceId })
          .from(circleMembers)
          .where(eq(circleMembers.circleId, place.circleId));

        const memberIds = circleMembersList.map((m) => m.deviceId);
        const action = isInside ? "arrived at" : "left";

        await sendPushToDevices(
          memberIds,
          `Place Alert`,
          `${device?.displayName || "A member"} ${action} ${place.name}`,
          {
            type: "place_alert",
            placeId: place.placeId,
            placeName: place.name,
            circleId: place.circleId,
            action,
            deviceId,
            lat: latest.lat,
            lng: latest.lng,
          }
        );

        console.log(
          `Geofence ${isInside ? "enter" : "exit"}: device ${deviceId} at place ${place.name}`
        );
      }
    }

    // 4. Broadcast SSE to circle members — get circles for this device
    const userCircles = await db
      .select({ circleId: circleMembers.circleId })
      .from(circleMembers)
      .where(eq(circleMembers.deviceId, deviceId));

    // Resolve sender display name for markers
    const [sender] = await db
      .select({ displayName: devices.displayName })
      .from(devices)
      .where(eq(devices.id, deviceId))
      .limit(1);

    // Which saved place (if any) the member is currently inside.
    let pinPlaceId: string | null = null;
    let pinPlaceName: string | null = null;
    let pinDistanceMeters: number | null = null;
    if (latest && userPlaces.length > 0) {
      const latestLat = Number(latest.lat);
      const latestLng = Number(latest.lng);
      if (Number.isFinite(latestLat) && Number.isFinite(latestLng)) {
        let nearest: { placeId: string; name: string; d: number; rad: number } | null = null;
        for (const p of userPlaces) {
          const plat = Number(p.lat);
          const plng = Number(p.lng);
          if (!Number.isFinite(plat) || !Number.isFinite(plng)) continue;
          const d = haversineMeters(latestLat, latestLng, plat, plng);
          const rad = Number(p.radiusMeters) ?? 150;
          if (d <= rad && (!nearest || d < nearest.d)) {
            nearest = { placeId: p.placeId, name: p.name, d, rad };
          }
        }
        if (nearest) {
          pinPlaceId = nearest.placeId;
          pinPlaceName = nearest.name;
          pinDistanceMeters = Math.round(nearest.d);
        }
      }
    }

    const pinPayload = {
      type: "location_update",
      deviceId,
      displayName: sender?.displayName ?? null,
      lat: latest.lat,
      lng: latest.lng,
      batteryLevel: latest.batteryLevel,
      isCharging: latest.isCharging,
      lastSeenAt: latest.recordedAt ? new Date(latest.recordedAt) : new Date(),
      placeId: pinPlaceId,
      placeName: pinPlaceName,
      distanceMeters: pinDistanceMeters,
    };

    userCircles.forEach((c) => {
      broadcastToCircle(c.circleId, pinPayload);
    });

    return res.json({ status: "ok", pointsInserted: points.length });
  } catch (error) {
    console.error("Locations batch error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================================
// Location History
// ============================================================
app.get("/api/devices/:deviceId/history", async (req, res) => {
  try {
    const { deviceId } = req.params;
    const hours = parseInt(req.query.hours as string) || 24;

    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const history = await db
      .select()
      .from(locationHistory)
      .where(
        and(
          eq(locationHistory.deviceId, deviceId),
          sql`${locationHistory.recordedAt} >= ${since}`
        )
      )
      .orderBy(desc(locationHistory.recordedAt));

    return res.json(history);
  } catch (error) {
    console.error("History error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================================
// Device Presence — "Here for", place match, status
// ============================================================
app.get("/api/devices/:deviceId/presence", async (req, res) => {
  try {
    const { deviceId } = req.params;
    const hours = parseInt(req.query.hours as string) || 48;

    const presence = await getDevicePresence(deviceId, hours);
    return res.json(presence);
  } catch (error) {
    console.error("Presence error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================================
// Circle Presence — presence for every member of a circle
// ============================================================
const circlePresenceCache = new Map<
  string,
  { data: Awaited<ReturnType<typeof getDevicePresence>>[]; ts: number }
>();
const CIRCLE_PRESENCE_TTL_MS = 30_000;

app.get("/api/circles/:circleId/presence", async (req, res) => {
  try {
    const { circleId } = req.params;
    const hours = parseInt(req.query.hours as string) || 48;

    // Fast path: in-process cache so re-opening the circle sheet doesn't
    // re-run N presence queries per member.
    const cached = circlePresenceCache.get(circleId);
    if (cached && Date.now() - cached.ts < CIRCLE_PRESENCE_TTL_MS) {
      return res.json(cached.data);
    }

    const [circle] = await db.select().from(circles).where(eq(circles.id, circleId)).limit(1);
    if (!circle) {
      return res.status(404).json({ error: "Circle not found" });
    }

    const members = await db
      .select({ deviceId: circleMembers.deviceId })
      .from(circleMembers)
      .where(eq(circleMembers.circleId, circleId));

    const presences = await Promise.all(
      members.map((m) => getDevicePresence(m.deviceId, hours))
    );

    const payload = presences.filter(Boolean);
    circlePresenceCache.set(circleId, { data: payload, ts: Date.now() });
    return res.json(payload);
  } catch (error) {
    console.error("Circle presence error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// Invalidate the circle presence cache on membership changes so the sheet
// reflects add/remove/role edits immediately.
function invalidateCirclePresence(circleId: string | undefined) {
  if (circleId) circlePresenceCache.delete(circleId);
}

// ============================================================
// SOS Endpoint — high-priority push to all circle members
// ============================================================
app.post("/api/sos", async (req, res) => {
  try {
    const { deviceId, circleId, lat, lng } = req.body;

    if (!deviceId || !circleId || lat === undefined || lng === undefined) {
      return res.status(400).json({ error: "deviceId, circleId, lat, and lng are required" });
    }

    const [membership] = await db
      .select()
      .from(circleMembers)
      .where(
        and(eq(circleMembers.circleId, circleId), eq(circleMembers.deviceId, deviceId))
      )
      .limit(1);

    if (!membership) {
      return res.status(403).json({ error: "Device is not a member of this circle" });
    }

    const [device] = await db
      .select({ displayName: devices.displayName })
      .from(devices)
      .where(eq(devices.id, deviceId))
      .limit(1);

    const members = await db
      .select({ deviceId: circleMembers.deviceId })
      .from(circleMembers)
      .where(
        and(eq(circleMembers.circleId, circleId), sql`${circleMembers.deviceId} <> ${deviceId}`)
      );

    const memberIds = members.map((m) => m.deviceId);

    await sendPushToDevices(
      memberIds,
      "🚨 SOS Alert",
      `${device?.displayName || "A member"} needs help`,
      {
        type: "sos",
        deviceId,
        circleId,
        lat,
        lng,
      }
    );

    // Broadcast to live foreground members over SSE so they see it instantly
    // even without a push token. The sender is excluded so they never alert themself.
    broadcastToCircle(circleId, {
      type: "sos",
      deviceId,
      displayName: device?.displayName ?? null,
      circleId,
      lat,
      lng,
    }, { excludeDeviceId: deviceId });

    console.log(
      `SOS from device ${deviceId} in circle ${circleId} at (${lat}, ${lng}) — notifying ${memberIds.length} members`
    );

    return res.json({
      status: "ok",
      message: "SOS sent",
      recipients: memberIds.length,
    });
  } catch (error) {
    console.error("SOS error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ============================================================
// SSE Endpoint — GET /stream/circles/:circleId
// No compression middleware (compression breaks expo/fetch streaming on Android)
// ============================================================
app.get("/stream/circles/:circleId", (req, res) => {
  const circleId = req.params.circleId;

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");

  // Initial connection message
  try {
    res.write(": connected\n\n");
  } catch {
    // Client already gone; don't register a dead connection.
    return;
  }

  const sseDeviceId = typeof req.query.deviceId === "string"
    ? req.query.deviceId
    : undefined;
  addSseConnection(circleId, res as http.ServerResponse, sseDeviceId);
  console.log(
    `sse connection circle=${circleId} device=${sseDeviceId ?? "(anonymous)"}`,
  );

  const cleanup = () => {
    removeSseConnection(circleId, res as http.ServerResponse);
  };

  req.on("close", cleanup);
  req.on("error", cleanup);
  res.on("error", cleanup);
  res.on("close", cleanup);
});

// ---------------------------------------------------------------------------
// Backfill: promote existing circle creators to admin (one-time migration).
// Safe to re-run; only flips rows that are still 'member' and are the creator.
// ---------------------------------------------------------------------------
async function backfillAdmins() {
  try {
    const result = await db.execute(sql`
      UPDATE circle_members cm
      SET role = 'admin'
      FROM circles c
      WHERE cm.circle_id = c.id
        AND cm.device_id = c.created_by
        AND cm.role IS DISTINCT FROM 'admin'
    `);
    console.log(`Backfilled admins: ${result.rowCount ?? 0} rows`);
  } catch (error) {
    console.error("Admin backfill skipped:", error);
  }
}

backfillAdmins().then(() => {
  app.listen(PORT, () => {
    console.log(`Life360 backend listening on port ${PORT}`);
  });
});
