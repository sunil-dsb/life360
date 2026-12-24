import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { Marker } from "@maplibre/maplibre-react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import { GLASS_INK_ON_PURPLE, GLASS_PURPLE } from "@/shared/theme/glass";
import { MAP_LAYER_SETTLE_OFFSET } from "@/features/locations/utils/mapLayerMotion";
import { MAX_CLUSTER_AVATARS } from "@/features/locations/utils/pinGrouping";
import {
  formatPinName,
  PIN_DROP_SHADOW,
  PIN_LABEL_BOTTOM_PAD,
  PIN_LABEL_GAP,
  PIN_LABEL_HEIGHT,
  PIN_LABEL_INK,
  PIN_LABEL_OFFSET,
  PIN_TAIL_HEIGHT,
  PinAvatarFace,
} from "./MemberPin";

export type ClusterPinMember = {
  userId: string;
  displayName: string;
  avatarUrl?: string | null;
};

type MemberClusterPinProps = {
  /** Unique marker id (cluster id from the pin grouping engine). */
  id: string;
  lat: number;
  lng: number;
  members: ClusterPinMember[];
  /** Fallback count if members array is omitted. */
  count?: number;
  /** Subtle fade applied while inspecting an unrelated notification event. */
  dimmed?: boolean;
  /** 0..1 layer visibility; lets filtered people pins fade instead of unmounting. */
  visibility?: SharedValue<number>;
  /** False while the layer is hidden or exiting so pins cannot capture touches. */
  interactive?: boolean;
  onPress?: () => void;
};

const GROUP_AVATAR_INNER = 38;
const GROUP_AVATAR_SLOT = GROUP_AVATAR_INNER + 4; // 42dp (2dp white ring cutout per slot)
const GROUP_AVATAR_RADIUS = 14;
const GROUP_SLOT_RADIUS = 16;
const GROUP_OVERLAP = 13;
const GROUP_RING_PAD = 2;
const GROUP_RING_HEIGHT = GROUP_AVATAR_SLOT + GROUP_RING_PAD * 2; // 46dp
const GROUP_PIN_HEIGHT = GROUP_RING_HEIGHT - 3 + PIN_TAIL_HEIGHT; // 53dp
const GROUP_TOP_PAD = 10; // Extra headroom so the count badge + shadow never clip
const GROUP_MARKER_WIDTH = 132;
const GROUP_PILL_MAX_WIDTH = 124;
const GROUP_TOTAL_HEIGHT = GROUP_TOP_PAD + GROUP_PIN_HEIGHT + PIN_LABEL_OFFSET;
const BADGE_SIZE = 22;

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
 * Stacked-avatar group marker rendered when 2+ members sit closer than ~44dp.
 * Displays up to 3 overlapping member avatars, a purple count badge, and a
 * compact label pill below.
 */
export function MemberClusterPin({
  id,
  lat,
  lng,
  members,
  count,
  dimmed = false,
  visibility,
  interactive = true,
  onPress,
}: MemberClusterPinProps) {
  const totalCount = Math.max(members.length, count ?? 0);
  const shownMembers = members.slice(0, MAX_CLUSTER_AVATARS);
  const extraCount = Math.max(0, totalCount - shownMembers.length);
  const badgeLabel = extraCount > 0 ? `+${extraCount}` : `${totalCount}`;
  const label = formatGroupLabel(members, totalCount);

  const visibilityStyle = useAnimatedStyle(() => {
    const progress = visibility ? visibility.value : 1;
    return {
      opacity: progress * (dimmed ? 0.42 : 1),
      transform: [
        { translateY: (1 - progress) * MAP_LAYER_SETTLE_OFFSET },
      ],
    };
  });

  return (
    <Marker
      id={id}
      lngLat={[lng, lat]}
      anchor="bottom"
      offset={[0, PIN_LABEL_OFFSET]}
      style={{ zIndex: dimmed ? 1 : 5 }}
      pointerEvents={interactive ? "auto" : "none"}
      onPress={
        interactive
          ? (event) => {
              event.stopPropagation?.();
              onPress?.();
            }
          : undefined
      }
    >
      <Animated.View
        style={[styles.marker, visibilityStyle]}
        pointerEvents={interactive ? "auto" : "none"}
        accessible={interactive}
        accessibilityRole={interactive ? "button" : undefined}
        accessibilityLabel={
          interactive ? `${label}, ${totalCount} members here` : undefined
        }
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? "auto" : "no-hide-descendants"}
      >
        <View style={styles.pinBody}>
          <View style={styles.capsuleWrap}>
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
                    fontSize={16}
                  />
                </View>
              ))}
            </View>
            <View style={styles.countBadge}>
              <Text style={styles.countText} allowFontScaling={false}>
                {badgeLabel}
              </Text>
            </View>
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
      </Animated.View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  marker: {
    width: GROUP_MARKER_WIDTH,
    height: GROUP_TOTAL_HEIGHT,
    alignItems: "center",
    paddingTop: GROUP_TOP_PAD,
    paddingBottom: PIN_LABEL_BOTTOM_PAD,
    filter: PIN_DROP_SHADOW,
  },
  pinBody: {
    height: GROUP_PIN_HEIGHT,
    alignItems: "center",
  },
  capsuleWrap: {
    position: "relative",
    alignItems: "center",
    justifyContent: "center",
  },
  ring: {
    height: GROUP_RING_HEIGHT,
    borderRadius: 19,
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
    position: "absolute",
    top: -6,
    right: -7,
    minWidth: BADGE_SIZE,
    height: BADGE_SIZE,
    paddingHorizontal: 5,
    borderRadius: BADGE_SIZE / 2,
    backgroundColor: GLASS_PURPLE,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 10,
  },
  countText: {
    color: GLASS_INK_ON_PURPLE,
    fontSize: 11,
    fontWeight: "800",
    lineHeight: 13,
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
