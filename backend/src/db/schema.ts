import {
  pgTable,
  uuid,
  text,
  varchar,
  doublePrecision,
  integer,
  boolean,
  timestamp,
  pgEnum,
  primaryKey,
  bigserial,
} from "drizzle-orm/pg-core";

export const devices = pgTable("devices", {
  id: uuid("id").primaryKey().defaultRandom(),
  displayName: text("display_name").notNull(),
  pushToken: text("push_token"),
  lastLat: doublePrecision("last_lat"),
  lastLng: doublePrecision("last_lng"),
  batteryLevel: integer("battery_level"),
  isCharging: boolean("is_charging").default(false).notNull(),
  lastSeenAt: timestamp("last_seen_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const circles = pgTable("circles", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  inviteCode: varchar("invite_code", { length: 6 }).unique().notNull(),
  createdBy: uuid("created_by")
    .references(() => devices.id)
    .notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const circleMembers = pgTable(
  "circle_members",
  {
    circleId: uuid("circle_id")
      .references(() => circles.id)
      .notNull(),
    deviceId: uuid("device_id")
      .references(() => devices.id)
      .notNull(),
    role: text("role").notNull().default("member"), // 'admin' | 'member'
    joinedAt: timestamp("joined_at").defaultNow().notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.circleId, table.deviceId] }),
  })
);

export const places = pgTable("places", {
  id: uuid("id").primaryKey().defaultRandom(),
  circleId: uuid("circle_id")
    .references(() => circles.id)
    .notNull(),
  name: text("name").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  radiusMeters: integer("radius_meters").default(150).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const placeStates = pgTable(
  "place_states",
  {
    deviceId: uuid("device_id")
      .references(() => devices.id)
      .notNull(),
    placeId: uuid("place_id")
      .references(() => places.id)
      .notNull(),
    isInside: boolean("is_inside").notNull(),
    lastTransitionAt: timestamp("last_transition_at").notNull(),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.deviceId, table.placeId] }),
  })
);

export const locationHistory = pgTable("location_history", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  deviceId: uuid("device_id")
    .references(() => devices.id)
    .notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  batteryLevel: integer("battery_level"),
  recordedAt: timestamp("recorded_at").notNull(),
});
