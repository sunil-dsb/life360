import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAuthStore } from "@/features/auth/store/authStore";
import {
  getPlacesForMember,
  type MemberHistoryPlaceDto,
} from "@/features/places/services/places";
import { getSharingPaused } from "@/lib/db";
import {
  confirmDialog,
  GlassButton,
  showDialog,
  SolidSurface,
} from "@/shared/components";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_PURPLE_DARK,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { formatUserFacingError } from "@/shared/utils/errorMessage";
import { AgeGateSheet } from "../components/AgeGateSheet";
import {
  createLiveLink,
  getMyAgeGateStatus,
  listMyLiveLinks,
  revokeLiveLink,
  setMyBirthMonthYear,
  type AgeGateStatusDto,
  type CreatedLiveLinkDto,
  type LiveLinkSummaryDto,
} from "../services/liveLinks";
import {
  deduplicateDestinations,
  DEFAULT_LIVE_LINK_TTL_MINUTES,
  formatDurationLabel,
  formatRemainingTime,
  formatViewerSummary,
  LIVE_LINK_TTL_OPTIONS,
  MAX_ACTIVE_LIVE_LINKS,
  parseLiveLinkErrorCode,
  stripLiveLinkErrorPrefix,
} from "../utils/liveLinkPolicy";

export default function LiveLinksScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const userId = useAuthStore((s) => s.userId);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sharingPaused, setSharingPaused] = useState(false);
  const [ageStatus, setAgeStatus] = useState<AgeGateStatusDto | null>(null);
  const [places, setPlaces] = useState<MemberHistoryPlaceDto[]>([]);
  const [activeLinks, setActiveLinks] = useState<LiveLinkSummaryDto[]>([]);
  const [selectedTtl, setSelectedTtl] = useState<number>(
    DEFAULT_LIVE_LINK_TTL_MINUTES,
  );
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [createdLink, setCreatedLink] = useState<CreatedLiveLinkDto | null>(
    null,
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [ageSheetOpen, setAgeSheetOpen] = useState(false);
  const [savingAge, setSavingAge] = useState(false);
  const [ageError, setAgeError] = useState<string | null>(null);
  const [pendingCreateAfterAge, setPendingCreateAfterAge] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadAll = useCallback(
    async (isRefresh = false) => {
      if (!userId) return;
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);

      try {
        const [paused, age, links, memberPlaces] = await Promise.all([
          getSharingPaused().catch(() => false),
          getMyAgeGateStatus(),
          listMyLiveLinks(),
          getPlacesForMember(userId).catch(() => []),
        ]);
        setSharingPaused(paused);
        setAgeStatus(age);
        setActiveLinks(links);
        setPlaces(deduplicateDestinations(memberPlaces));
        setNowMs(Date.now());
      } catch (e) {
        setLoadError(
          formatUserFacingError(e, "Could not load live location links."),
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [userId],
  );

  useFocusEffect(
    useCallback(() => {
      void loadAll(false);
    }, [loadAll]),
  );

  // Refresh countdowns and viewer counts while active links are visible.
  useFocusEffect(
    useCallback(() => {
      if (!userId || activeLinks.length === 0) return undefined;
      const pollId = setInterval(() => {
        void listMyLiveLinks()
          .then((links) => {
            setActiveLinks(links);
            setNowMs(Date.now());
          })
          .catch(() => undefined);
      }, 30_000);
      return () => clearInterval(pollId);
    }, [userId, activeLinks.length]),
  );

  // Refresh countdowns cleanly while active or newly created links exist.
  useEffect(() => {
    if (activeLinks.length === 0 && !createdLink) return;
    const id = setInterval(() => setNowMs(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [activeLinks.length, createdLink]);

  const selectedPlace = useMemo(
    () => places.find((p) => p.id === selectedPlaceId) ?? null,
    [places, selectedPlaceId],
  );

  const visibleActiveLinks = useMemo(
    () =>
      activeLinks.filter((link) => {
        const expMs = Date.parse(link.expiresAt);
        return !Number.isFinite(expMs) || expMs > nowMs;
      }),
    [activeLinks, nowMs],
  );

  const visibleCreatedLink = useMemo(() => {
    if (!createdLink) return null;
    const expMs = Date.parse(createdLink.expiresAt);
    if (Number.isFinite(expMs) && expMs <= nowMs) return null;
    return createdLink;
  }, [createdLink, nowMs]);

  const shareCreatedUrl = useCallback(async (link: CreatedLiveLinkDto) => {
    if (!link.shareUrl) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Viewer URL not set",
        message:
          "Set EXPO_PUBLIC_LIVE_LINK_BASE_URL to your deployed Vercel viewer URL in mobile/.env before sharing links.",
        confirmLabel: "OK",
      });
      return;
    }

    const destinationLine = link.destinationName
      ? `Heading to ${link.destinationName}. `
      : "";
    const durationLine = `Valid for ${formatDurationLabel(link.ttlMinutes)}.`;

    try {
      await Share.share({
        message: `Track my live location on SafeCordon: ${link.shareUrl}\n${destinationLine}${durationLine}`,
      });
    } catch {
      // User dismissed share sheet.
    }
  }, []);

  const performCreate = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      const created = await createLiveLink({
        ttlMinutes: selectedTtl,
        destinationName: selectedPlace?.name ?? null,
        destinationLat: selectedPlace?.lat ?? null,
        destinationLng: selectedPlace?.lng ?? null,
      });
      setCreatedLink(created);
      setActiveLinks((prev) => [created, ...prev.filter((x) => x.id !== created.id)]);
      setNowMs(Date.now());
      if (created.shareUrl) {
        await shareCreatedUrl(created);
      }
    } catch (e) {
      const code = parseLiveLinkErrorCode(e);
      if (code === "AGE_UNVERIFIED") {
        setPendingCreateAfterAge(true);
        setAgeError(null);
        setAgeSheetOpen(true);
        return;
      }
      if (code === "AGE_MINOR") {
        await loadAll(false);
        return;
      }
      const rawMessage = e instanceof Error ? e.message : "Could not create live link.";
      showDialog({
        icon: "alert-circle-outline",
        title: "Could not create link",
        message: stripLiveLinkErrorPrefix(rawMessage),
        confirmLabel: "OK",
      });
    } finally {
      setCreating(false);
    }
  }, [creating, selectedTtl, selectedPlace, shareCreatedUrl, loadAll]);

  const handleCreatePress = () => {
    if (sharingPaused) {
      showDialog({
        icon: "location-outline",
        title: "Location sharing is paused",
        message: "Turn on Location sharing in Settings before creating a live link.",
        confirmLabel: "Open Settings",
        onConfirm: () => router.back(),
      });
      return;
    }

    if (ageStatus && !ageStatus.hasBirthInfo) {
      setPendingCreateAfterAge(true);
      setAgeError(null);
      setAgeSheetOpen(true);
      return;
    }

    if (ageStatus && !ageStatus.isAdult) {
      showDialog({
        icon: "shield-checkmark-outline",
        title: "Adults only",
        message:
          "Public live location links are available for adults (18+) only. You can still share location privately inside your Family Circle.",
        confirmLabel: "OK",
      });
      return;
    }

    void performCreate();
  };

  const handleSaveAge = async (birthYear: number, birthMonth: number) => {
    if (savingAge) return;
    setSavingAge(true);
    setAgeError(null);
    try {
      const updated = await setMyBirthMonthYear(birthYear, birthMonth);
      setAgeStatus(updated);
      setAgeSheetOpen(false);
      if (!updated.isAdult) {
        setPendingCreateAfterAge(false);
        showDialog({
          icon: "shield-checkmark-outline",
          title: "Adults only",
          message:
            "Public live location links are available for adults (18+) only. Private location sharing inside your Family Circle still works.",
          confirmLabel: "OK",
        });
        return;
      }
      if (pendingCreateAfterAge) {
        setPendingCreateAfterAge(false);
        await performCreate();
      }
    } catch (e) {
      const raw = formatUserFacingError(e, "Could not save birth month and year.");
      setAgeError(stripLiveLinkErrorPrefix(raw));
    } finally {
      setSavingAge(false);
    }
  };

  const handleCopyUrl = async (link: CreatedLiveLinkDto) => {
    if (!link.shareUrl) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Viewer URL not set",
        message: "Set EXPO_PUBLIC_LIVE_LINK_BASE_URL in mobile/.env to copy links.",
        confirmLabel: "OK",
      });
      return;
    }
    await Clipboard.setStringAsync(link.shareUrl);
    setCopiedId(link.id);
    setTimeout(() => {
      setCopiedId((prev) => (prev === link.id ? null : prev));
    }, 1800);
  };

  const handleStopLink = async (link: LiveLinkSummaryDto) => {
    const confirmed = await confirmDialog({
      icon: "stop-circle-outline",
      tone: "danger",
      title: "Stop live link?",
      message:
        "Everyone with this link (including forwarded copies) will immediately lose access to your live location.",
      confirmLabel: "Stop link",
      cancelLabel: "Keep active",
    });
    if (!confirmed) return;

    setStoppingId(link.id);
    try {
      await revokeLiveLink(link.id);
      setActiveLinks((prev) => prev.filter((item) => item.id !== link.id));
      setCreatedLink((prev) => (prev?.id === link.id ? null : prev));
    } catch (e) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Could not stop link",
        message: formatUserFacingError(e, "Please try again."),
        confirmLabel: "OK",
      });
    } finally {
      setStoppingId(null);
    }
  };

  const isMinorLocked = Boolean(ageStatus?.hasBirthInfo && !ageStatus?.isAdult);
  const maxReached = visibleActiveLinks.length >= MAX_ACTIVE_LIVE_LINKS;

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={[
          styles.content,
          { paddingBottom: 32 + insets.bottom },
        ]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadAll(true)}
            tintColor={GLASS_PURPLE}
          />
        }
      >
        <SolidSurface style={styles.infoCard} washColor="#FFFFFF" shadowless>
          <View style={styles.infoIconTile}>
            <Ionicons name="link-outline" size={20} color={GLASS_PURPLE} />
          </View>
          <View style={styles.infoTextWrap}>
            <Text style={styles.infoTitle}>Temporary live location links</Text>
            <Text style={styles.infoSub}>
              Share your live pin with anyone for 15 min to 8 hours. Only your first name, live position, and optional destination distance are shown.
            </Text>
          </View>
        </SolidSurface>

        {loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color={GLASS_PURPLE} />
            <Text style={styles.mutedText}>Loading live links...</Text>
          </View>
        ) : loadError ? (
          <SolidSurface style={styles.noticeCard} washColor="#FEF2F2" shadowless>
            <Text style={styles.errorTitle}>{loadError}</Text>
            <GlassButton
              variant="secondary"
              onPress={() => void loadAll(false)}
              style={{ marginTop: 12 }}
            >
              Retry
            </GlassButton>
          </SolidSurface>
        ) : (
          <>
            {sharingPaused ? (
              <SolidSurface
                style={styles.amberCard}
                washColor="#FFFBEB"
                shadowless
              >
                <Ionicons name="pause-circle-outline" size={20} color="#B45309" />
                <Text style={styles.amberText}>
                  Location sharing is paused. Turn it back on in Settings to create a live link. Pausing sharing also stops active links automatically.
                </Text>
              </SolidSurface>
            ) : null}

            {isMinorLocked ? (
              <SolidSurface
                style={styles.amberCard}
                washColor="#FFFBEB"
                shadowless
              >
                <Ionicons
                  name="shield-checkmark-outline"
                  size={20}
                  color="#B45309"
                />
                <Text style={styles.amberText}>
                  Public live location links are available for adults (18+) only. Private location sharing inside your Circle remains available.
                </Text>
              </SolidSurface>
            ) : null}

            {visibleCreatedLink ? (
              <SolidSurface
                style={styles.createdCard}
                washColor="#F5F3FF"
                shadowless
              >
                <View style={styles.createdHeader}>
                  <View style={styles.createdDot} />
                  <Text style={styles.createdTitle}>Live link created</Text>
                  <TouchableOpacity
                    onPress={() => setCreatedLink(null)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss created link"
                  >
                    <Ionicons name="close" size={18} color={GLASS_INK_MUTED} />
                  </TouchableOpacity>
                </View>
                <Text style={styles.createdSub}>
                  Save or share it now. For security, the full link is only shown once.
                </Text>
                <Text style={styles.createdUrl} numberOfLines={2}>
                  {visibleCreatedLink.shareUrl ||
                    "Set EXPO_PUBLIC_LIVE_LINK_BASE_URL to generate the share URL."}
                </Text>
                <View style={styles.createdActions}>
                  <GlassButton
                    variant="primary"
                    icon="share-outline"
                    onPress={() => void shareCreatedUrl(visibleCreatedLink)}
                    fullWidth={false}
                    style={styles.halfBtn}
                  >
                    Share
                  </GlassButton>
                  <GlassButton
                    variant="secondary"
                    icon={copiedId === visibleCreatedLink.id ? "checkmark-outline" : "copy-outline"}
                    onPress={() => void handleCopyUrl(visibleCreatedLink)}
                    fullWidth={false}
                    style={styles.halfBtn}
                  >
                    {copiedId === visibleCreatedLink.id ? "Copied" : "Copy"}
                  </GlassButton>
                </View>
              </SolidSurface>
            ) : null}

            <View style={styles.sectionLabel}>
              <Text style={styles.sectionTitle}>Create a live link</Text>
            </View>
            <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
              <Text style={styles.label}>Duration</Text>
              <View style={styles.chipRow}>
                {LIVE_LINK_TTL_OPTIONS.map((opt) => {
                  const active = selectedTtl === opt.minutes;
                  return (
                    <TouchableOpacity
                      key={opt.minutes}
                      style={[styles.chip, active && styles.chipActive]}
                      onPress={() => setSelectedTtl(opt.minutes)}
                      activeOpacity={0.75}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          active && styles.chipTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={[styles.label, { marginTop: 16 }]}>
                Destination (optional)
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.destScroll}
              >
                <TouchableOpacity
                  style={[
                    styles.destChip,
                    selectedPlaceId === null && styles.destChipActive,
                  ]}
                  onPress={() => setSelectedPlaceId(null)}
                  activeOpacity={0.75}
                >
                  <Ionicons
                    name="navigate-outline"
                    size={15}
                    color={selectedPlaceId === null ? "#FFFFFF" : GLASS_INK}
                  />
                  <Text
                    style={[
                      styles.destChipText,
                      selectedPlaceId === null && styles.destChipTextActive,
                    ]}
                  >
                    No destination
                  </Text>
                </TouchableOpacity>

                {places.map((place) => {
                  const active = selectedPlaceId === place.id;
                  return (
                    <TouchableOpacity
                      key={place.id}
                      style={[styles.destChip, active && styles.destChipActive]}
                      onPress={() => setSelectedPlaceId(place.id)}
                      activeOpacity={0.75}
                    >
                      <Ionicons
                        name="location-outline"
                        size={15}
                        color={active ? "#FFFFFF" : GLASS_INK}
                      />
                      <Text
                        style={[
                          styles.destChipText,
                          active && styles.destChipTextActive,
                        ]}
                        numberOfLines={1}
                      >
                        {place.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>

              <Text style={styles.warningNote}>
                Anyone with this link can view your live location until it expires or you stop it (up to 20 unique viewers).
              </Text>

              <GlassButton
                variant="primary"
                icon="link-outline"
                loading={creating}
                disabled={creating || sharingPaused || isMinorLocked || maxReached}
                onPress={handleCreatePress}
                style={{ marginTop: 14, width: "100%" }}
              >
                {creating
                  ? "Creating..."
                  : maxReached
                    ? `Limit reached (${MAX_ACTIVE_LIVE_LINKS} active)`
                    : "Create & share live link"}
              </GlassButton>
            </SolidSurface>

            <View style={styles.sectionLabel}>
              <Text style={styles.sectionTitle}>
                Active links ({visibleActiveLinks.length} / {MAX_ACTIVE_LIVE_LINKS})
              </Text>
            </View>
            {visibleActiveLinks.length === 0 ? (
              <SolidSurface style={styles.emptyCard} washColor="#FFFFFF" shadowless>
                <Ionicons
                  name="radio-outline"
                  size={24}
                  color={GLASS_INK_MUTED}
                />
                <Text style={styles.emptyTitle}>No active live links</Text>
                <Text style={styles.emptySub}>
                  Links you create will appear here with viewer count and a Stop button.
                </Text>
              </SolidSurface>
            ) : (
              <SolidSurface style={styles.listCard} washColor="#FFFFFF" shadowless>
                {visibleActiveLinks.map((link, idx) => (
                  <View key={link.id}>
                    {idx > 0 ? <View style={styles.divider} /> : null}
                    <View style={styles.linkRow}>
                      <View style={styles.linkTextWrap}>
                        <View style={styles.linkTitleRow}>
                          <View style={styles.liveDot} />
                          <Text style={styles.linkTitle} numberOfLines={1}>
                            {link.destinationName
                              ? `To ${link.destinationName}`
                              : "Live location"}
                          </Text>
                        </View>
                        <Text style={styles.linkMeta}>
                          {formatRemainingTime(link.expiresAt, nowMs)} ·{" "}
                          {formatViewerSummary(link.viewerCount, link.maxViewers)}
                        </Text>
                      </View>
                      <TouchableOpacity
                        style={styles.stopBtn}
                        disabled={stoppingId === link.id}
                        onPress={() => void handleStopLink(link)}
                        activeOpacity={0.75}
                        accessibilityRole="button"
                        accessibilityLabel="Stop live link"
                      >
                        <Text style={styles.stopBtnText}>
                          {stoppingId === link.id ? "..." : "Stop"}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </SolidSurface>
            )}
          </>
        )}
      </ScrollView>

      <AgeGateSheet
        visible={ageSheetOpen}
        submitting={savingAge}
        serverError={ageError}
        onSubmit={(y, m) => void handleSaveAge(y, m)}
        onClose={() => {
          if (!savingAge) {
            setAgeSheetOpen(false);
            setPendingCreateAfterAge(false);
          }
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  infoCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    padding: 14,
    borderRadius: 18,
  },
  infoIconTile: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  infoTextWrap: {
    flex: 1,
  },
  infoTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_PURPLE_DARK,
  },
  infoSub: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
  },
  centerBox: {
    paddingVertical: 40,
    alignItems: "center",
    gap: 8,
  },
  mutedText: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
  },
  noticeCard: {
    marginTop: 14,
    padding: 16,
    borderRadius: 18,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_RED,
  },
  amberCard: {
    marginTop: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    padding: 13,
    borderRadius: 16,
  },
  amberText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: "#92400E",
    fontWeight: "500",
  },
  createdCard: {
    marginTop: 14,
    padding: 15,
    borderRadius: 18,
  },
  createdHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  createdDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: GLASS_GREEN,
  },
  createdTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_PURPLE_DARK,
  },
  createdSub: {
    marginTop: 5,
    fontSize: 12,
    color: GLASS_INK_MUTED,
    lineHeight: 17,
  },
  createdUrl: {
    marginTop: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: "#FFFFFF",
    fontSize: 12,
    color: GLASS_INK,
    fontWeight: "600",
  },
  createdActions: {
    marginTop: 12,
    flexDirection: "row",
    gap: 10,
  },
  halfBtn: {
    flex: 1,
  },
  sectionLabel: {
    marginTop: 18,
    marginBottom: 8,
    paddingHorizontal: 4,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK_MUTED,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  card: {
    padding: 16,
    borderRadius: 18,
  },
  label: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK,
    marginBottom: 8,
  },
  chipRow: {
    flexDirection: "row",
    gap: 6,
  },
  chip: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  chipActive: {
    backgroundColor: GLASS_PURPLE,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_INK,
  },
  chipTextActive: {
    color: "#FFFFFF",
  },
  destScroll: {
    gap: 8,
    paddingRight: 8,
  },
  destChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    maxWidth: 180,
  },
  destChipActive: {
    backgroundColor: GLASS_PURPLE,
  },
  destChipText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_INK,
  },
  destChipTextActive: {
    color: "#FFFFFF",
  },
  warningNote: {
    marginTop: 14,
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  emptyCard: {
    paddingVertical: 26,
    paddingHorizontal: 18,
    borderRadius: 18,
    alignItems: "center",
    gap: 6,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  emptySub: {
    fontSize: 13,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    lineHeight: 18,
  },
  listCard: {
    borderRadius: 18,
    paddingHorizontal: 14,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(36, 0, 71, 0.08)",
  },
  linkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 14,
  },
  linkTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  linkTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  liveDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: GLASS_GREEN,
  },
  linkTitle: {
    flex: 1,
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  linkMeta: {
    marginTop: 3,
    fontSize: 12,
    color: GLASS_INK_MUTED,
    fontWeight: "500",
  },
  stopBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.12)",
  },
  stopBtnText: {
    fontSize: 13,
    fontWeight: "700",
    color: "#B91C1C",
  },
});
