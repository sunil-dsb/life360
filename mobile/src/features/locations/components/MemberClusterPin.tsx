import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Marker } from "@maplibre/maplibre-react-native";

import { GLASS_INK_ON_PURPLE } from "@/shared/theme/glass";
import {
  formatPinName,
  PIN_DROP_SHADOW,
  PIN_LABEL_BOTTOM_PAD,
  PIN_LABEL_GAP,
  PIN_LABEL_HEIGHT,
  PIN_LABEL_INK,
  PIN_LABEL_OFFSET,
  PIN_PURPLE,
  PIN_TAIL_HEIGHT,
  PinAvatarFace,
} from "./MemberPin";

export type ClusterPinMember = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
};

type MemberClusterPinProps = {
  /** Unique marker id (cluster id from the pin layout). */
  id: string;
  lat: number;
  lng: number;
  members: ClusterPinMember[];
  /** Fallback count if members array is omitted. */
  count?: number;
  onPress?: () => void;
};

const GROUP_AVATAR_INNER = 44;
const GROUP_AVATAR_SLOT = GROUP_AVATAR_INNER + 4; // 48dp (2dp white ring cutout per slot)
const GROUP_AVATAR_RADIUS = 16;
const GROUP_SLOT_RADIUS = 18;
const GROUP_OVERLAP = 14;
const GROUP_RING_PAD = 2;
const GROUP_RING_HEIGHT = GROUP_AVATAR_SLOT + GROUP_RING_PAD * 2; // 52dp
const GROUP_PIN_HEIGHT = GROUP_RING_HEIGHT - 3 + PIN_TAIL_HEIGHT; // 59dp
const GROUP_MARKER_WIDTH = 148;
const GROUP_PILL_MAX_WIDTH = 138;
const GROUP_TOTAL_HEIGHT = GROUP_PIN_HEIGHT + PIN_LABEL_OFFSET;

function formatGroupLabel(members: ClusterPinMember[], totalCount: number): string {
  const firstNames = members
    .map((m) => formatPinName(m.displayName)?.split(/\s+/)[0] ?? null)
    .filter((n): n is string => Boolean(n));

  if (totalCount === 2 && firstNames.length === 2) {
    return `${firstNames[0]} & ${firstNames[1]}`;
  }
  if (totalCount > 2 && firstNames.length >= 1) {
    return `${firstNames[0]} +${totalCount - 1}`;
  }
  return `${totalCount} here`;
}

/**
 * Stacked-avatar group pin rendered when 2+ members overlap on the map.
 * Displays overlapping member avatars (plus a +N badge for 3+) framed in one
 * white squircle capsule pointing cleanly to their shared location, with a
 * compact label pill below — no leader lines or dots.
 */
export function MemberClusterPin({
  id,
  lat,
  lng,
  members,
  count,
  onPress,
}: MemberClusterPinProps) {
  const totalCount = Math.max(members.length, count ?? 0);
  const shownMembers = members.slice(0, 2);
  const extraCount = Math.max(0, totalCount - shownMembers.length);
  const label = formatGroupLabel(members, totalCount);

  return (
    <Marker
      id={id}
      lngLat={[lng, lat]}
      anchor="bottom"
      offset={[0, PIN_LABEL_OFFSET]}
      onPress={() => onPress?.()}
    >
      <View
        style={styles.marker}
        accessible
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${totalCount} members here`}
      >
        <View style={styles.pinBody}>
          <View style={styles.ring}>
            {shownMembers.map((member, index) => (
              <View
                key={member.userId}
                style={[
                  styles.avatarSlot,
                  index > 0 && styles.overlapSlot,
                  { zIndex: index + 1 },
                ]}
              >
                <PinAvatarFace
                  uri={member.avatarUrl}
                  initial={(member.displayName || member.userId || "?")
                    .charAt(0)
                    .toUpperCase()}
                  size={GROUP_AVATAR_INNER}
                  borderRadius={GROUP_AVATAR_RADIUS}
                  fontSize={18}
                />
              </View>
            ))}

            {extraCount > 0 && (
              <View
                style={[
                  styles.avatarSlot,
                  shownMembers.length > 0 && styles.overlapSlot,
                  { zIndex: shownMembers.length + 1 },
                ]}
              >
                <View style={styles.countBadge}>
                  <Text style={styles.countText} allowFontScaling={false}>
                    +{extraCount}
                  </Text>
                </View>
              </View>
            )}
          </View>
          <View style={styles.tail} />
        </View>

        <View style={styles.namePill}>
          <Text
            style={styles.nameText}
            numberOfLines={1}
            ellipsizeMode="tail"
            allowFontScaling={false}
          >
            {label}
          </Text>
        </View>
      </View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  marker: {
    width: GROUP_MARKER_WIDTH,
    height: GROUP_TOTAL_HEIGHT,
    alignItems: "center",
    paddingBottom: PIN_LABEL_BOTTOM_PAD,
    filter: PIN_DROP_SHADOW,
  },
  pinBody: {
    height: GROUP_PIN_HEIGHT,
    alignItems: "center",
  },
  ring: {
    height: GROUP_RING_HEIGHT,
    borderRadius: 21,
    padding: GROUP_RING_PAD,
    backgroundColor: "#FFFFFF",
    flexDirection: "row",
    alignItems: "center",
  },
  avatarSlot: {
    width: GROUP_AVATAR_SLOT,
    height: GROUP_AVATAR_SLOT,
    borderRadius: GROUP_SLOT_RADIUS,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  overlapSlot: {
    marginLeft: -GROUP_OVERLAP,
  },
  countBadge: {
    width: GROUP_AVATAR_INNER,
    height: GROUP_AVATAR_INNER,
    borderRadius: GROUP_AVATAR_RADIUS,
    backgroundColor: PIN_PURPLE,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: {
    color: GLASS_INK_ON_PURPLE,
    fontSize: 16,
    fontWeight: "800",
    lineHeight: 19,
    textAlign: "center",
    includeFontPadding: false,
  },
  tail: {
    position: "absolute",
    bottom: 0,
    width: 0,
    height: 0,
    borderLeftWidth: 11,
    borderRightWidth: 11,
    borderTopWidth: PIN_TAIL_HEIGHT,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderTopColor: "#FFFFFF",
  },
  namePill: {
    marginTop: PIN_LABEL_GAP,
    height: PIN_LABEL_HEIGHT,
    maxWidth: GROUP_PILL_MAX_WIDTH,
    paddingHorizontal: 8,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.96)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(36,0,71,0.14)",
    alignItems: "center",
    justifyContent: "center",
  },
  nameText: {
    color: PIN_LABEL_INK,
    fontSize: 11,
    fontWeight: "700",
    lineHeight: 13,
    textAlign: "center",
    includeFontPadding: false,
  },
});

MemberClusterPin.displayName = "MemberClusterPin";
