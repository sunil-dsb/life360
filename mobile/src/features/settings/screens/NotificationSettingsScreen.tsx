import Ionicons from "@expo/vector-icons/Ionicons";
import { useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  getNotificationStatus,
  requestNotifications,
  requestNotificationsOrSettings,
} from "@/features/permissions/services/permissions";
import {
  Collapsible,
  ContentSwap,
  GlassButton,
  Skeleton,
  SkeletonGroup,
  SolidSurface,
  showDialog,
} from "@/shared/components";
import { ErrorNotice } from "@/shared/components/ErrorNotice";
import {
  GLASS_GREEN,
  GLASS_INK,
  GLASS_INK_MUTED,
  GLASS_PURPLE,
  GLASS_RED,
  SCREEN_BACKGROUND,
} from "@/shared/theme/glass";
import { useNotificationInboxStore } from "@/features/notifications/store/notificationInboxStore";
import {
  formatQuietTime,
  formatTimezoneLabel,
  getNotificationPreferences,
  setSosAlarmMute,
  updateNotificationPreferences,
} from "../services/notifications";
import {
  SOS_MUTE_PRESETS,
  getSosMuteStatus,
} from "../services/sosMutePolicy";
import type { NotificationPreferencesDto } from "../types";

type QuietTarget = "start" | "end";

type PermissionSnapshot = {
  status: string;
  canAskAgain: boolean;
};

function NotificationSettingsSkeleton() {
  return (
    <ScrollView
      scrollEnabled={false}
      showsVerticalScrollIndicator={false}
      style={styles.scroll}
      contentContainerStyle={styles.scrollContent}
    >
      <SkeletonGroup>
        <View style={styles.skeletonHelper}>
          <Skeleton width="94%" height={12} radius={5} />
          <Skeleton
            width="68%"
            height={12}
            radius={5}
            style={styles.skeletonGapSmall}
          />
        </View>

        <SolidSurface style={styles.permissionCard} washColor="#FFFFFF" shadowless>
          <View style={styles.permissionRow}>
            <Skeleton width={38} height={38} radius={19} />
            <View style={styles.rowTextWrap}>
              <Skeleton width={142} height={15} radius={5} />
              <Skeleton
                width={216}
                height={12}
                radius={5}
                style={styles.skeletonGapSmall}
              />
            </View>
          </View>
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Skeleton width={54} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          {[0, 1, 2].map((row) => (
            <React.Fragment key={row}>
              {row > 0 ? <View style={styles.divider} /> : null}
              <View style={styles.rowInner}>
                <View style={styles.rowTextWrap}>
                  <Skeleton
                    width={row === 0 ? 178 : row === 1 ? 96 : 112}
                    height={15}
                    radius={5}
                  />
                  <Skeleton
                    width="100%"
                    height={12}
                    radius={5}
                    style={styles.skeletonGap}
                  />
                  {row !== 1 ? (
                    <Skeleton
                      width="72%"
                      height={12}
                      radius={5}
                      style={styles.skeletonGapSmall}
                    />
                  ) : null}
                </View>
                <Skeleton width={48} height={28} radius={14} />
              </View>
            </React.Fragment>
          ))}
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Skeleton width={92} height={16} radius={5} />
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.rowInner}>
            <View style={styles.rowTextWrap}>
              <Skeleton width={96} height={15} radius={5} />
              <Skeleton
                width="100%"
                height={12}
                radius={5}
                style={styles.skeletonGap}
              />
              <Skeleton
                width="64%"
                height={12}
                radius={5}
                style={styles.skeletonGapSmall}
              />
            </View>
            <Skeleton width={48} height={28} radius={14} />
          </View>
        </SolidSurface>
      </SkeletonGroup>
    </ScrollView>
  );
}

export default function NotificationSettingsScreen() {
  const insets = useSafeAreaInsets();

  const [prefs, setPrefs] = useState<NotificationPreferencesDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingLabel, setSavingLabel] = useState<string | null>(null);
  const [permission, setPermission] = useState<PermissionSnapshot | null>(null);
  const [permissionBusy, setPermissionBusy] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<QuietTarget | null>(null);

  const refreshPermission = useCallback(async () => {
    try {
      const result = await getNotificationStatus();
      setPermission({
        status: result.status,
        canAskAgain: result.canAskAgain !== false,
      });
    } catch {
      // Keep the last known state; the settings still load.
    }
  }, []);

  const loadPreferences = useCallback(async (isCancelled?: () => boolean) => {
    try {
      const data = await getNotificationPreferences();
      if (isCancelled?.()) return;
      setPrefs(data);
      useNotificationInboxStore.getState().setSosMutedUntil(data.sosMutedUntil);
      setLoadError(null);
    } catch (e) {
      if (!isCancelled?.()) {
        setLoadError(
          e instanceof Error ? e.message : "Failed to load notification settings."
        );
      }
    } finally {
      if (!isCancelled?.()) setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void refreshPermission();
      void loadPreferences(() => cancelled);
      return () => {
        cancelled = true;
      };
    }, [loadPreferences, refreshPermission])
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") void refreshPermission();
    });
    return () => sub.remove();
  }, [refreshPermission]);

  const persist = useCallback(
    async (next: NotificationPreferencesDto, label: string) => {
      if (!prefs || saving) return;
      const previous = prefs;
      setPrefs(next);
      setSaving(true);
      setSavingLabel(label);
      try {
        const saved = await updateNotificationPreferences({
          placeAlerts: next.placeAlerts,
          lowBatteryAlerts: next.lowBatteryAlerts,
          quietHoursEnabled: next.quietHoursEnabled,
          quietStart: next.quietStart,
          quietEnd: next.quietEnd,
        });
        setPrefs(saved);
      } catch (e) {
        setPrefs(previous);
        showDialog({
          icon: "alert-circle-outline",
          title: "Couldn't save changes",
          message: e instanceof Error ? e.message : "Please try again.",
          confirmLabel: "OK",
        });
      } finally {
        setSaving(false);
        setSavingLabel(null);
      }
    },
    [prefs, saving]
  );

  const applySosMute = useCallback(
    async (minutes: number) => {
      if (saving) return;
      setSaving(true);
      setSavingLabel(minutes > 0 ? "SOS pause" : "SOS alarm");
      try {
        const saved = await setSosAlarmMute(minutes);
        setPrefs(saved);
        useNotificationInboxStore.getState().setSosMutedUntil(saved.sosMutedUntil);
      } catch (e) {
        showDialog({
          icon: "alert-circle-outline",
          title: "Couldn't update SOS alarm",
          message: e instanceof Error ? e.message : "Please try again.",
          confirmLabel: "OK",
        });
      } finally {
        setSaving(false);
        setSavingLabel(null);
      }
    },
    [saving]
  );

  const handleMuteSosPress = useCallback(
    (minutes: number, label: string) => {
      if (saving) return;
      showDialog({
        icon: "notifications-off-outline",
        title: `Mute SOS alarm for ${label}?`,
        message:
          "You can do this once a day (max 2 hrs). Loud sirens and DND bypass will be silenced on your phone, while SOS alerts still appear silently in your inbox. Other circle members still ring normally.",
        confirmLabel: `Mute ${label}`,
        cancelLabel: "Cancel",
        onConfirm: () => {
          void applySosMute(minutes);
        },
      });
    },
    [applySosMute, saving]
  );

  const handleToggle = useCallback(
    (
      field: "placeAlerts" | "lowBatteryAlerts" | "quietHoursEnabled",
      value: boolean,
      label: string
    ) => {
      if (!prefs || saving) return;
      void persist({ ...prefs, [field]: value }, label);
    },
    [prefs, saving, persist]
  );

  const handleTimeSave = useCallback(
    (hhmm: string) => {
      if (!prefs || !pickerTarget || saving) return;
      const field = pickerTarget === "start" ? "quietStart" : "quietEnd";
      const target = pickerTarget;
      setPickerTarget(null);
      if (prefs[field] === hhmm) return;
      void persist(
        { ...prefs, [field]: hhmm },
        target === "start" ? "Quiet hours start" : "Quiet hours end"
      );
    },
    [prefs, pickerTarget, saving, persist]
  );

  const handlePermissionAction = useCallback(async () => {
    if (permissionBusy) return;
    setPermissionBusy(true);
    try {
      if (permission?.canAskAgain === false) {
        await requestNotificationsOrSettings();
      } else {
        await requestNotifications();
      }
      const result = await getNotificationStatus();
      setPermission({
        status: result.status,
        canAskAgain: result.canAskAgain !== false,
      });
    } catch (e) {
      showDialog({
        icon: "notifications-off-outline",
        title: "Couldn't update notification access",
        message: e instanceof Error ? e.message : "Please try again.",
        confirmLabel: "OK",
      });
    } finally {
      setPermissionBusy(false);
    }
  }, [permission, permissionBusy]);

  const notificationGranted = permission?.status === "granted";
  const showPermissionPrompt = permission != null && !notificationGranted;
  const stateKey = prefs
    ? "ready"
    : loading
      ? "loading"
      : loadError
        ? "error"
        : "empty";
  const sosMuteStatus = getSosMuteStatus(prefs);

  return (
    <View style={styles.container}>
      <StatusBar style="dark" />
      <ContentSwap stateKey={stateKey} fill>
        {stateKey === "loading" ? (
          <NotificationSettingsSkeleton />
        ) : stateKey === "error" && loadError ? (
          <View style={styles.errorWrap}>
            <ErrorNotice
              title="Couldn't load notification settings"
              message={loadError}
              onRetry={() => {
                setLoading(true);
                setLoadError(null);
                void Promise.all([refreshPermission(), loadPreferences()]);
              }}
            />
          </View>
        ) : stateKey === "ready" && prefs ? (
          <>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: Math.max(insets.bottom, 24) + 16 },
        ]}
      >
        <Text style={styles.helperText}>
          Choose which alerts reach you and when quiet hours apply. You can
          pause the loud SOS siren once a day (max 2 hrs).
        </Text>

        <Collapsible open={saving}>
          <View style={styles.savingRow}>
            <ActivityIndicator size="small" color={GLASS_PURPLE} />
            <Text style={styles.savingText}>
              {savingLabel ? `Saving ${savingLabel.toLowerCase()}…` : "Saving…"}
            </Text>
          </View>
        </Collapsible>

        <Collapsible open={permission != null}>
          {permission != null ? (
            <SolidSurface
              style={[
                styles.permissionCard,
                notificationGranted
                  ? styles.permissionCardOn
                  : styles.permissionCardOff,
              ]}
              washColor="#FFFFFF"
              shadowless
            >
            <View style={styles.permissionRow}>
              <View
                style={[
                  styles.permissionIcon,
                  notificationGranted
                    ? styles.permissionIconOn
                    : styles.permissionIconOff,
                ]}
              >
                <Ionicons
                  name={
                    notificationGranted
                      ? "notifications-outline"
                      : "notifications-off-outline"
                  }
                  size={20}
                  color={notificationGranted ? GLASS_GREEN : GLASS_RED}
                />
              </View>
              <View style={styles.permissionTextWrap}>
                <Text style={styles.permissionTitle}>
                  {notificationGranted
                    ? "Notifications are on"
                    : "Notifications are off"}
                </Text>
                <Text style={styles.permissionDesc}>
                  {notificationGranted
                    ? "Alerts can reach this device."
                    : "Turn on notifications on this device so alerts can reach you."}
                </Text>
              </View>
            </View>
            {showPermissionPrompt && (
              <TouchableOpacity
                style={styles.permissionButton}
                activeOpacity={0.75}
                disabled={permissionBusy}
                onPress={() => void handlePermissionAction()}
                accessibilityRole="button"
                accessibilityLabel={
                  permission.canAskAgain === false
                    ? "Open notification settings"
                    : "Allow notifications"
                }
              >
                {permissionBusy ? (
                  <ActivityIndicator size="small" color={GLASS_PURPLE} />
                ) : (
                  <Ionicons
                    name={
                      permission.canAskAgain === false
                        ? "settings-outline"
                        : "notifications-outline"
                    }
                    size={15}
                    color={GLASS_PURPLE}
                  />
                )}
                <Text style={styles.permissionButtonText}>
                  {permission.canAskAgain === false
                    ? "Open Settings"
                    : "Allow notifications"}
                </Text>
              </TouchableOpacity>
            )}
            </SolidSurface>
          ) : null}
        </Collapsible>

        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Alerts</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.rowInner}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>Place arrivals &amp; departures</Text>
              <Text style={styles.rowDesc}>
                Know when circle members arrive at or leave saved places.
              </Text>
            </View>
            <Switch
              value={prefs.placeAlerts}
              onValueChange={(value) =>
                handleToggle("placeAlerts", value, "Place alerts")
              }
              disabled={saving}
              trackColor={{ false: "rgba(26, 26, 30, 0.25)", true: GLASS_PURPLE }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Place arrival and departure alerts"
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.rowInner}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>Low battery</Text>
              <Text style={styles.rowDesc}>
                Get notified when a circle member&apos;s battery drops below 15%.
              </Text>
            </View>
            <Switch
              value={prefs.lowBatteryAlerts}
              onValueChange={(value) =>
                handleToggle("lowBatteryAlerts", value, "Low battery alerts")
              }
              disabled={saving}
              trackColor={{ false: "rgba(26, 26, 30, 0.25)", true: GLASS_PURPLE }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Low battery alerts"
            />
          </View>

          <View style={styles.divider} />

          <View style={styles.sosMuteSection}>
            <View style={styles.sosMuteHeaderRow}>
              <View style={styles.rowTextWrap}>
                <Text style={styles.rowTitle}>Emergency SOS alarm</Text>
                <Text style={styles.rowDesc}>
                  {sosMuteStatus.isMuted
                    ? `Loud siren muted until ${sosMuteStatus.mutedUntilLabel}. Alerts still arrive silently.`
                    : sosMuteStatus.usedToday
                      ? "SOS alarm is active. Daily pause used today (resets tomorrow)."
                      : "Pause loud SOS sirens once a day (max 2 hrs) during meetings."}
                </Text>
              </View>
              <View
                style={
                  sosMuteStatus.isMuted
                    ? styles.sosMutedBadge
                    : styles.alwaysOnBadge
                }
                accessible
                accessibilityLabel={
                  sosMuteStatus.isMuted
                    ? `SOS alarm muted until ${sosMuteStatus.mutedUntilLabel}`
                    : "Emergency SOS alarm is on"
                }
              >
                <Ionicons
                  name={sosMuteStatus.isMuted ? "volume-mute" : "shield-checkmark"}
                  size={11}
                  color={sosMuteStatus.isMuted ? "#B45309" : GLASS_GREEN}
                />
                <Text
                  style={
                    sosMuteStatus.isMuted
                      ? styles.sosMutedBadgeText
                      : styles.alwaysOnText
                  }
                >
                  {sosMuteStatus.isMuted ? "Muted" : "On"}
                </Text>
              </View>
            </View>

            <Collapsible
              open={sosMuteStatus.isMuted || sosMuteStatus.canMuteToday}
            >
              {sosMuteStatus.isMuted ? (
                <TouchableOpacity
                  style={[styles.sosResumeBtn, styles.sosControlSpacing]}
                  activeOpacity={0.75}
                  disabled={saving}
                  onPress={() => void applySosMute(0)}
                  accessibilityRole="button"
                  accessibilityLabel="Turn SOS alarm back on now"
                >
                  <Ionicons name="volume-high-outline" size={15} color={GLASS_PURPLE} />
                  <Text style={styles.sosResumeText}>Turn on now</Text>
                </TouchableOpacity>
              ) : sosMuteStatus.canMuteToday ? (
                <View style={[styles.sosPresetRow, styles.sosControlSpacing]}>
                  {SOS_MUTE_PRESETS.map((preset) => (
                    <TouchableOpacity
                      key={preset.minutes}
                      style={styles.sosPresetChip}
                      activeOpacity={0.75}
                      disabled={saving}
                      onPress={() =>
                        handleMuteSosPress(preset.minutes, preset.label)
                      }
                      accessibilityRole="button"
                      accessibilityLabel={`Mute SOS alarm for ${preset.label}`}
                    >
                      <Text style={styles.sosPresetText}>{preset.label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
            </Collapsible>
          </View>
        </SolidSurface>

        <View style={styles.sectionLabel}>
          <Text style={styles.sectionTitle}>Quiet hours</Text>
        </View>
        <SolidSurface style={styles.card} washColor="#FFFFFF" shadowless>
          <View style={styles.rowInner}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>Quiet hours</Text>
              <Text style={styles.rowDesc}>
                Mute non-emergency alerts during the times you choose.
              </Text>
            </View>
            <Switch
              value={prefs.quietHoursEnabled}
              onValueChange={(value) =>
                handleToggle("quietHoursEnabled", value, "Quiet hours")
              }
              disabled={saving}
              trackColor={{ false: "rgba(26, 26, 30, 0.25)", true: GLASS_PURPLE }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Quiet hours"
            />
          </View>

          <Collapsible open={prefs.quietHoursEnabled}>
            {prefs.quietHoursEnabled ? (
              <>
                <View style={styles.divider} />
                <TouchableOpacity
                style={styles.timeRow}
                activeOpacity={0.75}
                disabled={saving}
                onPress={() => setPickerTarget("start")}
                accessibilityRole="button"
                accessibilityLabel={`Quiet hours start, ${formatQuietTime(
                  prefs.quietStart
                )}`}
              >
                <View style={styles.timeIconWrap}>
                  <Ionicons name="moon-outline" size={18} color={GLASS_PURPLE} />
                </View>
                <Text style={styles.timeLabel}>Starts</Text>
                <Text style={styles.timeValue}>
                  {formatQuietTime(prefs.quietStart)}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={GLASS_INK_MUTED}
                />
              </TouchableOpacity>

              <View style={styles.divider} />

              <TouchableOpacity
                style={styles.timeRow}
                activeOpacity={0.75}
                disabled={saving}
                onPress={() => setPickerTarget("end")}
                accessibilityRole="button"
                accessibilityLabel={`Quiet hours end, ${formatQuietTime(
                  prefs.quietEnd
                )}`}
              >
                <View style={styles.timeIconWrap}>
                  <Ionicons
                    name="sunny-outline"
                    size={18}
                    color={GLASS_PURPLE}
                  />
                </View>
                <Text style={styles.timeLabel}>Ends</Text>
                <Text style={styles.timeValue}>
                  {formatQuietTime(prefs.quietEnd)}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={GLASS_INK_MUTED}
                />
              </TouchableOpacity>

              <Text style={styles.timezoneNote}>
                {`Times use your device timezone: ${formatTimezoneLabel(
                  prefs.timezone
                )}`}
              </Text>
              </>
            ) : null}
          </Collapsible>
        </SolidSurface>

        <Text style={styles.footnote}>
          Quiet hours only mute non-emergency alerts. Emergency SOS alerts are
          sent at any time.
        </Text>
      </ScrollView>

      {pickerTarget && (
        <TimePickerModal
          key={pickerTarget}
          title={
            pickerTarget === "start"
              ? "Quiet hours start"
              : "Quiet hours end"
          }
          value={
            pickerTarget === "start" ? prefs.quietStart : prefs.quietEnd
          }
          otherValue={
            pickerTarget === "start" ? prefs.quietEnd : prefs.quietStart
          }
          onCancel={() => setPickerTarget(null)}
          onSave={handleTimeSave}
        />
      )}
          </>
        ) : null}
      </ContentSwap>
    </View>
  );
}

function parseTime(hhmm: string): { hour: number; minute: number } {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm);
  const hour = match ? Math.min(23, Number(match[1])) : 22;
  const rawMinute = match ? Math.min(59, Number(match[2])) : 0;
  const roundedMinute = (Math.round(rawMinute / 5) * 5) % 60;
  return { hour, minute: roundedMinute };
}

function TimePickerModal({
  title,
  value,
  otherValue,
  onCancel,
  onSave,
}: {
  title: string;
  value: string;
  otherValue: string;
  onCancel: () => void;
  onSave: (hhmm: string) => void;
}) {
  const initial = parseTime(value);
  const [hour, setHour] = useState(initial.hour);
  const [minute, setMinute] = useState(initial.minute);
  const [error, setError] = useState<string | null>(null);

  const hhmm = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

  const bumpHour = (delta: number) => {
    setError(null);
    setHour((h) => (h + delta + 24) % 24);
  };

  const bumpMinute = (delta: number) => {
    setError(null);
    setMinute((m) => (m + delta + 60) % 60);
  };

  const handleSave = () => {
    if (hhmm === otherValue) {
      setError("Start and end times must be different.");
      return;
    }
    onSave(hhmm);
  };

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onCancel}
    >
      <Pressable style={styles.modalBackdrop} onPress={onCancel}>
        <Pressable
          style={styles.modalCard}
          onPress={() => {
            /* absorb taps on the card */
          }}
        >
          <Text style={styles.modalTitle}>{title}</Text>
          <Text style={styles.modalPreview}>{formatQuietTime(hhmm)}</Text>

          <View style={styles.stepperRow}>
            <View style={styles.stepperGroup}>
              <Text style={styles.stepperLabel}>Hour</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={styles.stepperButton}
                  activeOpacity={0.7}
                  onPress={() => bumpHour(-1)}
                  accessibilityRole="button"
                  accessibilityLabel="Decrease hour"
                >
                  <Ionicons name="remove" size={20} color={GLASS_INK} />
                </TouchableOpacity>
                <Text style={styles.stepperValue}>
                  {String(hour).padStart(2, "0")}
                </Text>
                <TouchableOpacity
                  style={styles.stepperButton}
                  activeOpacity={0.7}
                  onPress={() => bumpHour(1)}
                  accessibilityRole="button"
                  accessibilityLabel="Increase hour"
                >
                  <Ionicons name="add" size={20} color={GLASS_INK} />
                </TouchableOpacity>
              </View>
            </View>

            <View style={styles.stepperGroup}>
              <Text style={styles.stepperLabel}>Minute</Text>
              <View style={styles.stepperControls}>
                <TouchableOpacity
                  style={styles.stepperButton}
                  activeOpacity={0.7}
                  onPress={() => bumpMinute(-5)}
                  accessibilityRole="button"
                  accessibilityLabel="Decrease minutes by five"
                >
                  <Ionicons name="remove" size={20} color={GLASS_INK} />
                </TouchableOpacity>
                <Text style={styles.stepperValue}>
                  {String(minute).padStart(2, "0")}
                </Text>
                <TouchableOpacity
                  style={styles.stepperButton}
                  activeOpacity={0.7}
                  onPress={() => bumpMinute(5)}
                  accessibilityRole="button"
                  accessibilityLabel="Increase minutes by five"
                >
                  <Ionicons name="add" size={20} color={GLASS_INK} />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          <Text style={styles.modalHint}>
            Adjust the hour and minutes in 5-minute steps.
          </Text>
          {error && <Text style={styles.modalError}>{error}</Text>}

          <View style={styles.modalActions}>
            <TouchableOpacity
              style={styles.modalCancel}
              activeOpacity={0.7}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
            <GlassButton
              onPress={handleSave}
              fullWidth={false}
              width={140}
              height={46}
              accessibilityLabel={`Save ${title.toLowerCase()}`}
            >
              Save
            </GlassButton>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
  },
  center: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
    alignItems: "center",
    justifyContent: "center",
  },
  errorWrap: {
    flex: 1,
    backgroundColor: SCREEN_BACKGROUND,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  scroll: {
    flex: 1,
  },
  skeletonHelper: {
    marginHorizontal: 16,
    marginBottom: 12,
  },
  skeletonGap: {
    marginTop: 5,
  },
  skeletonGapSmall: {
    marginTop: 4,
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
  savingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    marginHorizontal: 16,
    marginBottom: 10,
  },
  savingText: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_PURPLE,
  },
  permissionCard: {
    marginHorizontal: 16,
    marginBottom: 4,
    overflow: "hidden",
  },
  permissionCardOn: {
    backgroundColor: "rgba(16, 185, 129, 0.06)",
  },
  permissionCardOff: {
    backgroundColor: "rgba(239, 68, 68, 0.05)",
  },
  permissionRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 11,
  },
  permissionIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  permissionIconOn: {
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  permissionIconOff: {
    backgroundColor: "rgba(239, 68, 68, 0.10)",
  },
  permissionTextWrap: {
    flex: 1,
    gap: 2,
  },
  permissionTitle: {
    fontSize: 14,
    fontWeight: "700",
    color: GLASS_INK,
  },
  permissionDesc: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
  },
  permissionButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginHorizontal: 14,
    marginBottom: 12,
    height: 40,
    borderRadius: 12,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  permissionButtonText: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  sectionLabel: {
    paddingHorizontal: 16,
    marginTop: 14,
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
  rowInner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    padding: 16,
    gap: 12,
  },
  rowTextWrap: {
    flex: 1,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "600",
    color: GLASS_INK,
  },
  rowDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: GLASS_INK_MUTED,
    marginTop: 2,
  },
  divider: {
    height: 1,
    backgroundColor: "rgba(0, 0, 0, 0.06)",
    marginHorizontal: 16,
  },
  alwaysOnBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(16, 185, 129, 0.12)",
  },
  alwaysOnText: {
    fontSize: 11,
    fontWeight: "700",
    color: GLASS_GREEN,
  },
  sosMuteSection: {
    padding: 16,
  },
  sosControlSpacing: {
    marginTop: 12,
  },
  sosMuteHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  sosMutedBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "#FEF3C7",
  },
  sosMutedBadgeText: {
    fontSize: 11,
    fontWeight: "700",
    color: "#B45309",
  },
  sosPresetRow: {
    flexDirection: "row",
    gap: 8,
  },
  sosPresetChip: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: "#F3EEFF",
    borderWidth: 1,
    borderColor: "rgba(124, 58, 237, 0.18)",
  },
  sosPresetText: {
    fontSize: 12.5,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  sosResumeBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: "rgba(124, 58, 237, 0.12)",
  },
  sosResumeText: {
    fontSize: 13,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 10,
  },
  timeIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: "rgba(124, 58, 237, 0.10)",
    alignItems: "center",
    justifyContent: "center",
  },
  timeLabel: {
    flex: 1,
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK,
  },
  timeValue: {
    fontSize: 15,
    fontWeight: "700",
    color: GLASS_PURPLE,
  },
  timezoneNote: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
    paddingHorizontal: 16,
    paddingBottom: 13,
  },
  footnote: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
    marginHorizontal: 16,
    marginTop: 2,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(10, 8, 24, 0.5)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  modalCard: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  modalPreview: {
    fontSize: 34,
    fontWeight: "800",
    color: GLASS_PURPLE,
    textAlign: "center",
    marginTop: 8,
    marginBottom: 16,
  },
  stepperRow: {
    flexDirection: "row",
    gap: 12,
  },
  stepperGroup: {
    flex: 1,
    alignItems: "center",
    gap: 6,
  },
  stepperLabel: {
    fontSize: 12,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
  stepperControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepperButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(36, 0, 71, 0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  stepperValue: {
    minWidth: 30,
    fontSize: 20,
    fontWeight: "700",
    color: GLASS_INK,
    textAlign: "center",
  },
  modalHint: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_INK_MUTED,
    textAlign: "center",
    marginTop: 14,
  },
  modalError: {
    fontSize: 12,
    lineHeight: 17,
    color: GLASS_RED,
    textAlign: "center",
    marginTop: 8,
  },
  modalActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 18,
    gap: 12,
  },
  modalCancel: {
    flex: 1,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 16,
  },
  modalCancelText: {
    fontSize: 14,
    fontWeight: "600",
    color: GLASS_INK_MUTED,
  },
});
