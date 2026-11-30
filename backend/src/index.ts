import "dotenv/config";

import http from "http";
import express from "express";
import cors from "cors";
import compression from "compression";
import { db, devices, circles, circleMembers, places, placeStates, locationHistory } from "./db/client";
import { eq, and, desc, sql } from "drizzle-orm";

const app = express();
const PORT = process.env.PORT || 3000;

// Critical routing rule: JSON body parsing + compression only on /api/*
app.use("/api", cors());
app.use("/api", compression());
app.use("/api", express.json());

// ============================================================
// SSE Connection Store (in-memory, single-process MVP)
// Map<circleId, Set<Response>>
// ============================================================
const sseConnections = new Map<string, Set<http.ServerResponse>>();

function addSseConnection(circleId: string, res: http.ServerResponse) {
  if (!sseConnections.has(circleId)) {
    sseConnections.set(circleId, new Set());
  }
  sseConnections.get(circleId)!.add(res);
}

function removeSseConnection(circleId: string, res: http.ServerResponse) {
  sseConnections.get(circleId)?.delete(res);
  if (sseConnections.get(circleId)?.size === 0) {
    sseConnections.delete(circleId);
  }
}

function broadcastToCircle(circleId: string, data: unknown) {
  const payload = `data: ${JSON.stringify(data)}\n\n`;
  const connections = sseConnections.get(circleId);
  if (!connections) return;

  connections.forEach((res) => {
    try {
      res.write(payload);
    } catch (err) {
      // Connection likely dead; remove it
      connections.delete(res);
    }
  });
}

// Heartbeat: send `: ping\n\n` every 25 seconds to all SSE connections
setInterval(() => {
  const heartbeat = ": ping\n\n";
  sseConnections.forEach((connections) => {
    connections.forEach((res) => {
      try {
        res.write(heartbeat);
      } catch (err) {
        connections.delete(res);
      }
    });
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
    .where(sql`${devices.id} IN (${deviceIds.map((id) => `'${id}'`).join(", ")})`);

  await Promise.all(
    devicesWithTokens
      .filter((d) => d.pushToken)
      .map((d) => sendExpoPushNotification(d.pushToken!, title, body, data))
  );
}

// ============================================================
// Health check
// ============================================================
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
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

    await db.insert(circleMembers).values({ circleId: circle.id, deviceId: createdBy });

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

// Get circle details with members and places
app.get("/api/circles/:circleId", async (req, res) => {
  try {
    const { circleId } = req.params;

    const [circle] = await db.select().from(circles).where(eq(circles.id, circleId)).limit(1);
    if (!circle) {
      return res.status(404).json({ error: "Circle not found" });
    }

    const members = await db
      .select({
        deviceId: circleMembers.deviceId,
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

    return res.json({ ...circle, members, places: circlePlaces });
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

    await db.delete(placeStates).where(eq(placeStates.placeId, placeId));

    const [deleted] = await db.delete(places).where(eq(places.id, placeId)).returning();

    if (!deleted) {
      return res.status(404).json({ error: "Place not found" });
    }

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

    // 1. Bulk-insert points into locationHistory
    await db.insert(locationHistory).values(
      points.map((p) => ({
        deviceId,
        lat: p.lat,
        lng: p.lng,
        batteryLevel: p.batteryLevel ?? null,
        recordedAt: p.recordedAt ? new Date(p.recordedAt) : new Date(),
      }))
    );

    // 2. Update devices with the latest point
    const latest = points[points.length - 1];
    await db
      .update(devices)
      .set({
        lastLat: latest.lat,
        lastLng: latest.lng,
        batteryLevel: latest.batteryLevel ?? null,
        isCharging: latest.isCharging ?? false,
        lastSeenAt: new Date(),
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

    const pinPayload = {
      type: "location_update",
      deviceId,
      displayName: sender?.displayName ?? null,
      lat: latest.lat,
      lng: latest.lng,
      batteryLevel: latest.batteryLevel,
      isCharging: latest.isCharging,
      lastSeenAt: new Date(),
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
  res.write(": connected\n\n");

  addSseConnection(circleId, res as http.ServerResponse);

  req.on("close", () => {
    removeSseConnection(circleId, res as http.ServerResponse);
  });

  req.on("error", () => {
    removeSseConnection(circleId, res as http.ServerResponse);
  });
});

app.listen(PORT, () => {
  console.log(`Life360 backend listening on port ${PORT}`);
});
