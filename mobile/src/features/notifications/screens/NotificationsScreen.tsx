import Ionicons from "@expo/vector-icons/Ionicons";
import { Stack, useFocusEffect, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuthStore } from "@/features/auth/store/authStore";
import {
  getMyCircles,
  type CircleSummaryDto,
} from "@/features/circles/services/circles";
import { setSosAlarmMute } from "@/features/settings/services/notifications";
import {
  formatMuteUntilTime,
  isSosAlarmMutedNow,
} from "@/features/settings/services/sosMutePolicy";
import { supabase, syncRealtimeAuth } from "@/lib/supabase";
import {
  ContentSwap,
  Presence,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  showDialog,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import {
  NOTIFICATION_FILTERS,
  formatNotificationTime,
  groupNotificationsByDay,
  resolveNotificationMapFocus,
  resolveNotificationVisual,
} from "../notificationRegistry";
import {
  NOTIFICATIONS_PAGE_SIZE,
  deleteUserNotification,
  getMyNotifications,
  markNotificationsRead,
} from "../services/inbox";
import { useNotificationInboxStore } from "../store/notificationInboxStore";
import type { NotificationFilter, UserNotificationDto } from "../types";

const NOTIFICATION_PAGE_INIT_FLAG = false;
let inboxRealtimeSeq = 0;

function emptyStateCopy(filter: NotificationFilter): {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
} {
  switch (filter) {
    case "unread":
      return {
        icon: "checkmark-done-circle-outline",
        title: "You're all caught up",
        body: "Every delivered notification has been read.",
      };
    case "sos":
      return {
        icon: "shield-checkmark-outline",
        title: "No SOS alerts",
        body: "Emergency alerts and cancellations from your circle will appear here.",
      };
    case "places":
      return {
        icon: "location-outline",
        title: "No place alerts yet",
        body: "Arrivals and departures from your saved places will show up here.",
      };
    case "battery":
      return {
        icon: "battery-dead-outline",
        title: "No low battery alerts",
        body: "Alerts when a circle member's battery drops below 15% will appear here.",
      };
    default:
      return {
        icon: "notifications-off-outline",
        title: "No notifications yet",
        body: "Circle SOS, place, and low battery alerts delivered to you will appear here.",
      };
  }
}

function NotificationCardSkeleton() {
  return (
    <SolidSurface style={styles.itemCard} washColor="#FFFFFF" shadowless>
      <View style={styles.itemRow}>
        <Skeleton width={42} height={42} radius={13} />
        <View style={styles.itemContent}>
          <View style={styles.itemTop}>
            <Skeleton width="58%" height={15} radius={5} />
            <Skeleton width={38} height={11} radius={5} />
          </View>
          <Skeleton
            width="94%"
            height={12}
            radius={5}
            style={styles.skeletonBodyGap}
          />
          <Skeleton
            width="68%"
            height={12}
            radius={5}
            style={styles.skeletonBodyGapSmall}
          />
          <View style={styles.itemMetaRow}>
            <Skeleton width={54} height={18} radius={9} />
            <Skeleton width={72} height={11} radius={5} />
          </View>
        </View>
      </View>
    </SolidSurface>
  );
}

function NotificationListSkeleton() {
  return (
    <SkeletonGroup style={styles.skeletonList}>
      <Skeleton width={72} height={12} radius={5} style={styles.skeletonSectionTitle} />
      <NotificationCardSkeleton />
      <NotificationCardSkeleton />
      <NotificationCardSkeleton />
      <Skeleton width={88} height={12} radius={5} style={styles.skeletonSectionTitle} />
      <NotificationCardSkeleton />
      <NotificationCardSkeleton />
    </SkeletonGroup>
  );
}

export default function NotificationsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const userId = useAuthStore((s) => s.userId);
  const unreadCount = useNotificationInboxStore((s) => s.unreadCount);
  const setUnreadCount = useNotificationInboxStore((s) => s.setUnreadCount);
  const decrementUnread = useNotificationInboxStore((s) => s.decrementUnread);
  const refreshUnreadCount = useNotificationInboxStore(
    (s) => s.refreshUnreadCount
  );
  const setPendingMapFocus = useNotificationInboxStore(
    (s) => s.setPendingMapFocus
  );
  const sosMutedUntil = useNotificationInboxStore((s) => s.sosMutedUntil);
  const setSosMutedUntil = useNotificationInboxStore((s) => s.setSosMutedUntil);
  const [resumingSos, setResumingSos] = useState(false);
  const isSosMuted = isSosAlarmMutedNow(sosMutedUntil);
  const sosMutedLabel = isSosMuted ? formatMuteUntilTime(sosMutedUntil) : "";

  const handleResumeSosAlarm = useCallback(async () => {
    if (resumingSos) return;
    setResumingSos(true);
    try {
      const saved = await setSosAlarmMute(0);
      setSosMutedUntil(saved.sosMutedUntil);
    } catch {
      // Non-fatal: user can also turn it on in Alert settings.
    } finally {
      setResumingSos(false);
    }
  }, [resumingSos, setSosMutedUntil]);

  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [circleFilter, setCircleFilter] = useState<string | null>(null);
  const [circles, setCircles] = useState<CircleSummaryDto[]>([]);
  const [items, setItems] = useState<UserNotificationDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [hasMore, setHasMore] = useState(NOTIFICATION_PAGE_INIT_FLAG);
  const [error, setError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);
  const filterRef = useRef<NotificationFilter>(filter);
  const circleFilterRef = useRef<string | null>(circleFilter);
  const hasItemsRef = useRef(false);

  const circleNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of circles) map[c.id] = c.name;
    return map;
  }, [circles]);

  useEffect(() => {
    filterRef.current = filter;
    circleFilterRef.current = circleFilter;
    hasItemsRef.current = items.length > 0;
  }, [circleFilter, filter, items.length]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void getMyCircles()
      .then((rows) => {
        if (!cancelled) setCircles(rows);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const loadInitial = useCallback(
    async (
      targetFilter: NotificationFilter,
      options?: { silent?: boolean; circleId?: string | null }
    ) => {
      const seq = ++requestSeqRef.current;
      const targetCircleId =
        options?.circleId !== undefined ? options.circleId : circleFilterRef.current;
      if (!options?.silent) setLoading(true);
      try {
        const [rows] = await Promise.all([
          getMyNotifications({
            limit: NOTIFICATIONS_PAGE_SIZE,
            filter: targetFilter,
            circleId: targetCircleId,
          }),
          refreshUnreadCount(),
        ]);
        if (requestSeqRef.current !== seq) return;
        setItems(rows);
        setHasMore(rows.length === NOTIFICATIONS_PAGE_SIZE);
        setError(null);
      } catch (e) {
        if (requestSeqRef.current === seq) {
          setError(
            e instanceof Error ? e.message : "Failed to load notifications."
          );
        }
      } finally {
        if (requestSeqRef.current === seq) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [refreshUnreadCount]
  );

  useFocusEffect(
    useCallback(() => {
      void loadInitial(filterRef.current, { silent: hasItemsRef.current });
    }, [loadInitial])
  );

  // Live refresh when new notifications arrive while viewing the inbox.
  useEffect(() => {
    if (!userId) return undefined;
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    const subId = ++inboxRealtimeSeq;

    void (async () => {
      await syncRealtimeAuth().catch(() => undefined);
      if (cancelled) return;
      channel = supabase
        .channel(`notifications-screen:${userId}:${subId}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "user_notifications",
            filter: `user_id=eq.${userId}`,
          },
          () => {
            void loadInitial(filterRef.current, { silent: true });
          }
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [loadInitial, userId]);

  const handleFilterChange = useCallback(
    (nextFilter: NotificationFilter) => {
      if (nextFilter === filter) return;
      setFilter(nextFilter);
      setHasMore(false);
      setError(null);
      // Clear the old rows so the filtered list never swaps in place at the
      // previous scroll offset; loading shows a stable centered state first.
      setItems([]);
      void loadInitial(nextFilter, { circleId: circleFilter });
    },
    [circleFilter, filter, loadInitial]
  );

  const handleCircleFilterChange = useCallback(
    (nextCircleId: string | null) => {
      if (nextCircleId === circleFilter) return;
      setCircleFilter(nextCircleId);
      setHasMore(false);
      setError(null);
      setItems([]);
      void loadInitial(filter, { circleId: nextCircleId });
    },
    [circleFilter, filter, loadInitial]
  );

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void loadInitial(filter, { silent: true, circleId: circleFilter });
  }, [circleFilter, filter, loadInitial]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || !hasMore || items.length === 0) return;
    const tail = items[items.length - 1];
    setLoadingMore(true);
    try {
      const more = await getMyNotifications({
        limit: NOTIFICATIONS_PAGE_SIZE,
        beforeCreatedAt: tail.createdAt,
        beforeId: tail.id,
        filter,
        circleId: circleFilter,
      });
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        const unique = more.filter((x) => !seen.has(x.id));
        return [...prev, ...unique];
      });
      setHasMore(more.length === NOTIFICATIONS_PAGE_SIZE);
    } catch {
      // Keep loaded rows visible; user can tap Load more again.
    } finally {
      setLoadingMore(false);
    }
  }, [circleFilter, filter, hasMore, items, loadingMore]);

  const handleMarkAllRead = useCallback(async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    const nowIso = new Date().toISOString();
    setItems((prev) =>
      filter === "unread"
        ? []
        : prev.map((item) =>
            item.readAt ? item : { ...item, readAt: nowIso }
          )
    );
    setUnreadCount(0);
    try {
      const remaining = await markNotificationsRead(null);
      setUnreadCount(remaining);
    } catch {
      void loadInitial(filter, { silent: true });
    } finally {
      setMarkingAll(false);
    }
  }, [filter, loadInitial, markingAll, setUnreadCount, unreadCount]);

  const handleOpenNotification = useCallback(
    (item: UserNotificationDto) => {
      if (!item.readAt) {
        const nowIso = new Date().toISOString();
        decrementUnread(1);
        setItems((prev) =>
          filter === "unread"
            ? prev.filter((x) => x.id !== item.id)
            : prev.map((x) => (x.id === item.id ? { ...x, readAt: nowIso } : x))
        );
        void markNotificationsRead([item.id])
          .then((remaining) => setUnreadCount(remaining))
          .catch(() => undefined);
      }

      const focus = resolveNotificationMapFocus(item);
      if (focus) {
        setPendingMapFocus(focus);
        router.dismissTo("/map");
      }
    },
    [decrementUnread, filter, router, setPendingMapFocus, setUnreadCount]
  );

  const handleRemoveNotification = useCallback(
    (item: UserNotificationDto) => {
      showDialog({
        tone: "danger",
        icon: "trash-outline",
        title: "Remove notification?",
        message: "This will clear it from your notification history.",
        confirmLabel: "Remove",
        cancelLabel: "Cancel",
        onConfirm: async () => {
          const deleted = await deleteUserNotification(item.id);
          if (deleted) {
            setItems((prev) => prev.filter((x) => x.id !== item.id));
            if (!item.readAt) decrementUnread(1);
          }
        },
      });
    },
    [decrementUnread]
  );

  const sections = useMemo(() => groupNotificationsByDay(items), [items]);
  const emptyCopy = useMemo(() => emptyStateCopy(filter), [filter]);

  const stateKey =
    loading && items.length === 0
      ? "loading"
      : error && items.length === 0
        ? "error"
        : items.length === 0
          ? "empty"
          : "ready";

  const headerRight = useCallback(
    () => (
      <View style={styles.headerActions}>
        {unreadCount > 0 && (
          <Pressable
            onPress={() => void handleMarkAllRead()}
            disabled={markingAll}
            hitSlop={8}
            style={({ pressed }) => [
              styles.markAllHeaderBtn,
              pressed && styles.pressedFade,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Mark all notifications as read"
          >
            <Text style={styles.markAllHeaderText}>
              {markingAll ? "Saving..." : "Mark all read"}
            </Text>
          </Pressable>
        )}
        <Pressable
          onPress={() => router.push("/notification-settings")}
          hitSlop={8}
          style={({ pressed }) => [
            styles.headerIconBtn,
            pressed && styles.pressedFade,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Notification preferences"
        >
          <Ionicons name="settings-outline" size={21} color={GLASS_INK} />
        </Pressable>
      </View>
    ),
    [handleMarkAllRead, markingAll, router, unreadCount]
  );

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerTitle: "Notifications", headerRight }} />
      <StatusBar style="dark" />

      {/* Filter pills */}
      <View style={styles.filterBarWrap}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterBar}
        >
          {NOTIFICATION_FILTERS.map((f) => {
            const active = f.id === filter;
            const showCount = f.id === "unread" && unreadCount > 0;
            return (
              <TouchableOpacity
                key={f.id}
                style={[styles.filterChip, active && styles.filterChipActive]}
                activeOpacity={0.75}
                onPress={() => handleFilterChange(f.id)}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text
                  style={[
                    styles.filterLabel,
                    active && styles.filterLabelActive,
                  ]}
                >
                  {showCount ? `${f.label} (${unreadCount})` : f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {circles.length >= 2 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.circleFilterBar}
          >
            <TouchableOpacity
              style={[
                styles.circleFilterChip,
                circleFilter === null && styles.circleFilterChipActive,
              ]}
              activeOpacity={0.75}
              onPress={() => handleCircleFilterChange(null)}
              accessibilityRole="tab"
              accessibilityState={{ selected: circleFilter === null }}
            >
              <Text
                style={[
                  styles.circleFilterLabel,
                  circleFilter === null && styles.circleFilterLabelActive,
                ]}
              >
                All circles
              </Text>
            </TouchableOpacity>
            {circles.map((c) => {
              const active = circleFilter === c.id;
              return (
                <TouchableOpacity
                  key={c.id}
                  style={[
                    styles.circleFilterChip,
                    active && styles.circleFilterChipActive,
                  ]}
                  activeOpacity={0.75}
                  onPress={() => handleCircleFilterChange(c.id)}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                >
                  <Text
                    style={[
                      styles.circleFilterLabel,
                      active && styles.circleFilterLabelActive,
                    ]}
                    numberOfLines={1}
                  >
                    {c.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : null}
      </View>

      <Presence
        visible={isSosMuted}
        from="top"
        distance={8}
        duration={200}
        exitDuration={140}
        style={styles.sosMuteBanner}
      >
        <Ionicons name="volume-mute" size={15} color="#B45309" />
        <Text style={styles.sosMuteBannerText} numberOfLines={1}>
          {sosMutedLabel
            ? `SOS alarm muted until ${sosMutedLabel}`
            : "SOS alarm is muted"}
        </Text>
        <Pressable
          onPress={() => void handleResumeSosAlarm()}
          disabled={resumingSos}
          hitSlop={8}
          style={({ pressed }) => [
            styles.sosMuteResumeBtn,
            pressed && styles.pressedFade,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Turn SOS alarm back on"
        >
          <Text style={styles.sosMuteResumeText}>
            {resumingSos ? "Saving..." : "Turn on"}
          </Text>
        </Pressable>
      </Presence>

      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "loading" ? (
          <NotificationListSkeleton />
        ) : stateKey === "error" && error ? (
          <View style={styles.errorWrap}>
            <ErrorNotice
              title="Couldn't load notifications"
              message={error}
              onRetry={() => {
                setError(null);
                void loadInitial(filter);
              }}
            />
          </View>
        ) : (
          <SectionList
            style={styles.bodyFill}
            key={filter}
            sections={sections}
            keyExtractor={(item) => item.id}
            stickySectionHeadersEnabled={false}
            maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
            contentContainerStyle={[
              styles.listContent,
              sections.length === 0 && styles.emptyListContent,
              { paddingBottom: Math.max(insets.bottom, 20) + 16 },
            ]}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
                tintColor={GLASS_PURPLE}
                colors={[GLASS_PURPLE]}
              />
            }
            renderSectionHeader={({ section }) => (
              <Text style={styles.sectionTitle}>{section.title}</Text>
            )}
            renderItem={({ item }) => {
              const visual = resolveNotificationVisual(item);
              const isUnread = !item.readAt;
              const isMappable = resolveNotificationMapFocus(item) !== null;
              const payloadCircleName =
                typeof item.payload?.circle_name === "string" &&
                item.payload.circle_name.trim()
                  ? item.payload.circle_name.trim()
                  : null;
              const circleLabel =
                payloadCircleName ??
                (item.circleId ? circleNameById[item.circleId] ?? null : null);

              return (
                <SolidSurface
                  style={[styles.itemCard, isUnread && styles.itemCardUnread]}
                  washColor={isUnread ? "#FAF7FF" : "#FFFFFF"}
                  shadowless
                >
                  <TouchableOpacity
                    style={styles.itemRow}
                    activeOpacity={0.75}
                    onPress={() => handleOpenNotification(item)}
                    onLongPress={() => handleRemoveNotification(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.title}. ${item.body}. ${
                      isUnread ? "Unread" : "Read"
                    }`}
                  >
                    <View
                      style={[
                        styles.iconTile,
                        { backgroundColor: visual.softBg },
                      ]}
                    >
                      <Ionicons
                        name={visual.icon}
                        size={20}
                        color={visual.accentColor}
                      />
                    </View>

                    <View style={styles.itemContent}>
                      <View style={styles.itemTop}>
                        <Text
                          style={[
                            styles.itemTitle,
                            isUnread && styles.itemTitleUnread,
                          ]}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                        <View style={styles.itemTimeWrap}>
                          <Text style={styles.itemTime}>
                            {formatNotificationTime(item.createdAt)}
                          </Text>
                          {isUnread && <View style={styles.unreadDot} />}
                        </View>
                      </View>

                      <Text style={styles.itemBody} numberOfLines={2}>
                        {item.body}
                      </Text>

                      <View style={styles.itemMetaRow}>
                        <View
                          style={[
                            styles.kindBadge,
                            { backgroundColor: visual.softBg },
                          ]}
                        >
                          <Text
                            style={[
                              styles.kindBadgeText,
                              { color: visual.accentColor },
                            ]}
                          >
                            {visual.badgeLabel}
                          </Text>
                        </View>
                        {circleLabel ? (
                          <View style={styles.circleBadge}>
                            <Ionicons
                              name="people-outline"
                              size={11}
                              color={GLASS_INK_MUTED}
                            />
                            <Text
                              style={styles.circleBadgeText}
                              numberOfLines={1}
                            >
                              {circleLabel}
                            </Text>
                          </View>
                        ) : null}
                        {isMappable && (
                          <Text style={styles.tapHint}>View on map</Text>
                        )}
                      </View>
                    </View>
                  </TouchableOpacity>
                </SolidSurface>
              );
            }}
            ListEmptyComponent={
              <SolidSurface style={styles.emptyCard} washColor="#FFFFFF" shadowless>
                <View style={styles.emptyIconTile}>
                  <Ionicons
                    name={emptyCopy.icon}
                    size={28}
                    color={GLASS_PURPLE}
                  />
                </View>
                <Text style={styles.emptyTitle}>{emptyCopy.title}</Text>
                <Text style={styles.emptyBody}>{emptyCopy.body}</Text>
                <TouchableOpacity
                  style={styles.prefsLink}
                  activeOpacity={0.75}
                  onPress={() => router.push("/notification-settings")}
                  accessibilityRole="button"
                  accessibilityLabel="Open alert preferences"
                >
                  <Ionicons
                    name="options-outline"
                    size={15}
                    color={GLASS_PURPLE}
                  />
                  <Text style={styles.prefsLinkText}>Manage alert settings</Text>
                </TouchableOpacity>
              </SolidSurface>
            }
            ListFooterComponent={
              hasMore ? (
                <TouchableOpacity
                  style={styles.loadMoreBtn}
                  activeOpacity={0.75}
                  disabled={loadingMore}
                  onPress={() => void handleLoadMore()}
                >
                  <View style={styles.loadMoreInner}>
                    <ContentSwap
                      stateKey={loadingMore ? "loading" : "label"}
                      animateHeight={false}
                      rise={0}
                      style={styles.loadMoreCenter}
                    >
                      {loadingMore ? (
                        <ActivityIndicator size="small" color={GLASS_PURPLE} />
                      ) : (
                        <Text style={styles.loadMoreText}>Load older alerts</Text>
                      )}
                    </ContentSwap>
                  </View>
                </TouchableOpacity>
              ) : undefined
            }
          />
        )}
      </ContentSwap>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  markAllHeaderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  markAllHeaderText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  pressedFade: {
    opacity: 0.6,
  },
  filterBarWrap: {
    paddingTop: 10,
    paddingBottom: 6,
  },
  filterBar: {
    paddingHorizontal: 16,
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E4E1EE",
  },
  filterChipActive: {
    backgroundColor: GLASS_PURPLE,
    borderColor: GLASS_PURPLE,
  },
  filterLabel: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  filterLabelActive: {
    color: "#FFFFFF",
  },
  circleFilterBar: {
    paddingHorizontal: 16,
    paddingTop: 8,
    gap: 6,
  },
  circleFilterChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.06)",
    maxWidth: 160,
  },
  circleFilterChipActive: {
    backgroundColor: "rgba(124, 58, 237, 0.16)",
  },
  circleFilterLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  circleFilterLabelActive: {
    color: GLASS_PURPLE,
    fontWeight: "700",
  },
  sosMuteBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "#FEF3C7",
  },
  sosMuteBannerText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
    color: "#92400E",
  },
  sosMuteResumeBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#FFFFFF",
  },
  sosMuteResumeText: {
    fontSize: 12,
    fontWeight: "700",
    color: "#92400E",
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  errorWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  emptyListContent: {
    flexGrow: 1,
    justifyContent: "center",
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    marginTop: 12,
    marginBottom: 8,
    marginLeft: 2,
  },
  itemCard: {
    marginBottom: 10,
    overflow: "hidden",
    // Always reserve the border width so unread → read never changes height.
    borderWidth: 1,
    borderColor: "transparent",
  },
  itemCardUnread: {
    borderColor: "rgba(124, 58, 237, 0.22)",
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    padding: 14,
    gap: 12,
  },
  iconTile: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  itemContent: {
    flex: 1,
    gap: 4,
  },
  itemTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  itemTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  itemTitleUnread: {
    fontWeight: "700",
  },
  itemTimeWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  itemTime: {
    fontSize: 12,
    color: GLASS_INK_MUTED,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: GLASS_PURPLE,
  },
  itemBody: {
    fontSize: 13.5,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
  },
  itemMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    marginTop: 4,
  },
  kindBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  kindBadgeText: {
    fontSize: 11,
    fontWeight: "700",
  },
  circleBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "#F3F1F8",
    maxWidth: 150,
  },
  circleBadgeText: {
    fontSize: 11,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  tapHint: {
    fontSize: 11.5,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  emptyCard: {
    padding: 28,
    alignItems: "center",
  },
  emptyIconTile: {
    width: 60,
    height: 60,
    borderRadius: 20,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
    marginBottom: 6,
    textAlign: "center",
  },
  emptyBody: {
    fontSize: 14,
    lineHeight: 20,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    maxWidth: 270,
  },
  prefsLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 18,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
  },
  prefsLinkText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  loadMoreBtn: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
    marginTop: 4,
  },
  loadMoreInner: {
    minHeight: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  loadMoreCenter: {
    alignItems: "center",
    justifyContent: "center",
  },
  loadMoreText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  bodyFill: {
    flex: 1,
  },
  skeletonList: {
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 24,
  },
  skeletonSectionTitle: {
    marginTop: 12,
    marginBottom: 12,
    marginLeft: 2,
  },
  skeletonBodyGap: {
    marginTop: 5,
  },
  skeletonBodyGapSmall: {
    marginTop: 6,
  },
});
