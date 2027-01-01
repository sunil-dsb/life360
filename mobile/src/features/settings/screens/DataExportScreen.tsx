import Ionicons from "@expo/vector-icons/Ionicons";
import * as Clipboard from "expo-clipboard";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Collapsible,
  ContentSwap,
  GlassButton,
  SolidSurface,
  showDialog,
} from "@/shared/components";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import {
  exportMyData,
  serializeDataExport,
  summarizeDataExport,
} from "../services/dataExport";
import type { AccountDataExport } from "../types";

function formatDateTime(iso: string | null): string {
  if (!iso) return "N/A";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "N/A";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatDate(iso: string | null): string {
  if (!iso) return "N/A";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "N/A";
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

const INCLUDED_ITEMS = [
  "Profile, account email & Google link status",
  "Circles, memberships & saved places",
  "Emergency contacts & notification preferences",
  "Signed-in devices & sessions",
  "Live location and up to 30 days of location history",
];

export default function DataExportScreen() {
  const insets = useSafeAreaInsets();

  const [exportData, setExportData] = useState<AccountDataExport | null>(null);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"share" | "copy" | null>(null);

  const summary = useMemo(
    () => (exportData ? summarizeDataExport(exportData) : null),
    [exportData]
  );

  const handleGenerate = useCallback(async () => {
    if (generating) return;
    setGenerating(true);
    setError(null);
    try {
      const data = await exportMyData();
      setExportData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not export your data.");
    } finally {
      setGenerating(false);
    }
  }, [generating]);

  const handleShare = useCallback(async () => {
    if (!exportData || busyAction) return;
    setBusyAction("share");
    try {
      await Share.share({
        title: "SafeCordon data export",
        message: serializeDataExport(exportData),
      });
    } catch (e) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Couldn't share export",
        message:
          e instanceof Error
            ? `${e.message} Try Copy JSON instead.`
            : "Try Copy JSON instead.",
        confirmLabel: "OK",
      });
    } finally {
      setBusyAction(null);
    }
  }, [exportData, busyAction]);

  const handleCopy = useCallback(async () => {
    if (!exportData || busyAction) return;
    setBusyAction("copy");
    try {
      await Clipboard.setStringAsync(serializeDataExport(exportData));
      showDialog({
        tone: "success",
        icon: "checkmark-circle-outline",
        title: "Export copied",
        message: "Your data export JSON was copied to the clipboard.",
        confirmLabel: "OK",
      });
    } catch (e) {
      showDialog({
        icon: "alert-circle-outline",
        title: "Couldn't copy export",
        message: e instanceof Error ? e.message : "Please try again.",
        confirmLabel: "OK",
      });
    } finally {
      setBusyAction(null);
    }
  }, [exportData, busyAction]);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
      >
        <Text style={styles.helperText}>
          Get a copy of the data tied to your SafeCordon account. Exports are
          generated on demand and contain only your own information.
        </Text>

        <ContentSwap stateKey={exportData ? "ready" : "intro"}>
        {!exportData ? (
          <>
            <View style={styles.sectionLabel}>
              <Text style={styles.sectionTitle}>What&apos;s included</Text>
            </View>
            <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
              {INCLUDED_ITEMS.map((item, index) => (
                <View key={item}>
                  {index > 0 && <View style={styles.divider} />}
                  <View style={styles.includeRow}>
                    <View style={styles.includeIcon}>
                      <Ionicons
                        name="checkmark"
                        size={14}
                        color={GLASS_GREEN}
                      />
                    </View>
                    <Text style={styles.includeText}>{item}</Text>
                  </View>
                </View>
              ))}
            </SolidSurface>

            <Collapsible open={!!error}>
              {error ? (
                <View style={styles.errorCard}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={17}
                    color={GLASS_RED}
                  />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}
            </Collapsible>

            <View style={styles.actionWrap}>
              <GlassButton
                icon="cloud-download-outline"
                onPress={() => void handleGenerate()}
                loading={generating}
                disabled={generating}
                accessibilityLabel="Generate data export"
              >
                Generate export
              </GlassButton>
            </View>
          </>
        ) : (
          <>
            <View style={styles.sectionLabel}>
              <Text style={styles.sectionTitle}>Export ready</Text>
            </View>
            <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
              <View style={styles.readyHeader}>
                <View style={styles.readyIcon}>
                  <Ionicons
                    name="document-text-outline"
                    size={20}
                    color={GLASS_GREEN}
                  />
                </View>
                <View style={styles.readyTextWrap}>
                  <Text style={styles.readyTitle}>
                    {exportData.profile.displayName || "Your account"}
                  </Text>
                  <Text style={styles.readySub}>
                    {exportData.profile.email || "No email on session"} ·{" "}
                    {formatDateTime(exportData.exportedAt)}
                  </Text>
                </View>
              </View>

              <View style={styles.divider} />

              <View style={styles.statsGrid}>
                <StatTile label="Circles" value={summary?.circles ?? 0} />
                <StatTile label="Places" value={summary?.places ?? 0} />
                <StatTile
                  label="Emergency contacts"
                  value={summary?.emergencyContacts ?? 0}
                />
                <StatTile label="Devices" value={summary?.devices ?? 0} />
                <StatTile
                  label="History points"
                  value={summary?.historyPoints ?? 0}
                />
              </View>

              {summary && summary.historyPoints > 0 && (
                <>
                  <View style={styles.divider} />
                  <View style={styles.historyRow}>
                    <Ionicons
                      name="time-outline"
                      size={15}
                      color={GLASS_INK_MUTED}
                    />
                    <Text style={styles.historyText}>
                      {`History range: ${formatDate(summary.historyFrom)} – ${formatDate(
                        summary.historyTo
                      )}`}
                    </Text>
                  </View>
                </>
              )}
            </SolidSurface>

            <Collapsible open={!!error}>
              {error ? (
                <View style={styles.errorCard}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={17}
                    color={GLASS_RED}
                  />
                  <Text style={styles.errorText}>{error}</Text>
                </View>
              ) : null}
            </Collapsible>

            <View style={styles.actionWrap}>
              <GlassButton
                icon="share-outline"
                onPress={() => void handleShare()}
                loading={busyAction === "share"}
                disabled={busyAction !== null}
                accessibilityLabel="Share data export"
              >
                Share export
              </GlassButton>
              <GlassButton
                variant="secondary"
                icon="copy-outline"
                onPress={() => void handleCopy()}
                loading={busyAction === "copy"}
                disabled={busyAction !== null}
                accessibilityLabel="Copy data export JSON"
              >
                Copy JSON
              </GlassButton>
              <TouchableOpacity
                style={styles.regenerateButton}
                activeOpacity={0.7}
                disabled={generating || busyAction !== null}
                onPress={() => void handleGenerate()}
                accessibilityRole="button"
                accessibilityLabel="Generate fresh export"
              >
                {generating ? (
                  <ActivityIndicator size="small" color={GLASS_PURPLE} />
                ) : null}
                <Text style={styles.regenerateText}>
                  {generating ? "Generating…" : "Generate fresh export"}
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={styles.footnote}>
              Location history in exports is limited to the last{" "}
              {exportData.retentionDays} days, matching our retention window.
            </Text>
          </>
        )}
        </ContentSwap>
      </ScrollView>
    </View>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <View style={styles.statTile}>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 14,
  },
  helperText: {
    fontSize: 13,
    lineHeight: 19,
    color: GLASS_INK_MUTED,
    marginHorizontal: 16,
    marginBottom: 12,
  },
  sectionLabel: {
    paddingHorizontal: 16,
    marginTop: 4,
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "600",
    color: GLASS_INK,
  },
  card: {
    marginHorizontal: 16,
    marginBottom: 12,
    overflow: "hidden",
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginHorizontal: 16,
  },
  includeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  includeIcon: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  includeText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    color: GLASS_INK,
  },
  errorCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "rgba(239, 68, 68, 0.08)",
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK,
  },
  actionWrap: {
    marginHorizontal: 16,
    gap: 10,
  },
  regenerateButton: {
    flexDirection: "row",
    gap: 6,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
  },
  regenerateText: {
    fontSize: 13,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  footnote: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
    marginHorizontal: 16,
    marginTop: 12,
  },
  readyHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  readyIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(16, 185, 129, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  readyTextWrap: {
    flex: 1,
    gap: 2,
  },
  readyTitle: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_INK,
  },
  readySub: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    padding: 14,
  },
  statTile: {
    flexBasis: "47%",
    flexGrow: 1,
    borderRadius: 12,
    backgroundColor: "rgba(36, 0, 71, 0.04)",
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 2,
  },
  statValue: {
    fontSize: 20,
    fontWeight: "800",
    color: GLASS_PURPLE,
  },
  statLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  historyRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  historyText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
});
