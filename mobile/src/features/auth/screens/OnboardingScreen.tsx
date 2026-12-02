import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { Button, StyleSheet, Text, TextInput, View } from "react-native";
import { StatusBar } from "expo-status-bar";

import {
  setDeviceId,
  setDisplayName,
  setCircleId,
  saveUserCircle,
  getDeviceId,
  getDisplayName,
} from "@/lib/db";
import { APP_CONFIG } from "@/lib/config";
import { registerDevice, createCircle, joinCircle } from "../services/auth";

type Step = "name" | "create-circle" | "join-circle";

export default function OnboardingScreen() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("name");
  const [displayName, setDisplayNameText] = useState("");
  const [circleName, setCircleName] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function generateUUID(): string {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(
      /[xy]/g,
      (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === "x" ? r : (r & 0x3) | 0x8;
        return v.toString(16);
      }
    );
  }

  useEffect(() => {
    async function ensureIdentity() {
      try {
        const [deviceId, savedName] = await Promise.all([
          getDeviceId(),
          getDisplayName(),
        ]);
        if (deviceId && savedName) {
          router.replace("/map");
          return;
        }
        if (!deviceId) {
          const newId = generateUUID();
          await setDeviceId(newId);
        }
        if (savedName) setDisplayNameText(savedName);
      } catch (e) {
        console.warn("Ensure identity failed:", e instanceof Error ? e.message : e);
      }
    }
    void ensureIdentity();
  }, [router]);

  async function handleSaveName() {
    if (!displayName.trim()) {
      setError("Please enter your display name.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const deviceId = await getDeviceId();
      if (!deviceId) throw new Error("Missing device identity.");
      await registerDevice(deviceId, displayName.trim());
      // Persist locally only after the server accepted the registration
      await setDisplayName(displayName.trim());
      setStep("create-circle");
    } catch (err: any) {
      setError(
        err?.message ||
          `Can't reach the server at ${APP_CONFIG.apiBase}. Is the backend running and the phone connected over USB (adb reverse tcp:3000 tcp:3000)?`
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleCreateCircle() {
    if (!circleName.trim()) {
      setError("Please enter a circle name.");
      return;
    }
    const deviceId = await getDeviceId();
    if (!deviceId) {
      setError("Missing device identity. Restart onboarding.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const circle = await createCircle(circleName.trim(), deviceId);
      if (!circle?.id) {
        setError("Failed to create circle.");
        return;
      }
      await setCircleId(circle.id);
      await saveUserCircle({
        id: circle.id,
        name: circle.name,
        inviteCode: circle.inviteCode,
      });
      router.replace("/map");
    } catch (err: any) {
      setError(err?.message || "Could not create circle. Try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleJoinCircle() {
    const code = inviteCode.trim().toUpperCase();
    if (!code) {
      setError("Please enter an invite code.");
      return;
    }
    const deviceId = await getDeviceId();
    if (!deviceId) {
      setError("Missing device identity. Restart onboarding.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await joinCircle(deviceId, code);
      const circle = result.circle;
      if (!circle?.id) {
        setError("Invalid invite code.");
        return;
      }
      await setCircleId(circle.id);
      await saveUserCircle({
        id: circle.id,
        name: circle.name,
        inviteCode: circle.inviteCode,
      });
      router.replace("/map");
    } catch (err: any) {
      setError(err?.message || "Could not join circle. Try again.");
    } finally {
      setLoading(false);
    }
  }

  const isJoinStep = step === "join-circle";

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      <Text style={styles.title}>Life360</Text>

      {step === "name" ? (
        <>
          <Text style={styles.subtitle}>
            What should we call you on the map?
          </Text>
          <TextInput
            style={styles.input}
            placeholder="Display name"
            value={displayName}
            onChangeText={setDisplayNameText}
            autoCapitalize="words"
            autoFocus
          />
          <Button
            title={loading ? "Saving…" : "Continue"}
            onPress={handleSaveName}
            disabled={loading || !displayName.trim()}
          />
        </>
      ) : (
        <>
          <Text style={styles.subtitle}>
            {isJoinStep ? "Join a circle with an invite code." : "Create or join a circle."}
          </Text>

          <View style={styles.segmented}>
            <Button
              title="Create"
              color="#666"
              onPress={() => {
                setStep("create-circle");
                setError("");
              }}
            />
            <Button
              title="Join"
              color="#666"
              onPress={() => {
                setStep("join-circle");
                setError("");
              }}
            />
          </View>

          {isJoinStep ? (
            <>
              <TextInput
                style={styles.input}
                placeholder="6-char invite code"
                value={inviteCode}
                onChangeText={setInviteCode}
                autoCapitalize="characters"
                maxLength={6}
              />
              <Button
                title={loading ? "Joining…" : "Join circle"}
                onPress={handleJoinCircle}
                disabled={loading || inviteCode.length !== 6}
              />
            </>
          ) : (
            <>
              <TextInput
                style={styles.input}
                placeholder="Circle name"
                value={circleName}
                onChangeText={setCircleName}
                autoCapitalize="words"
              />
              <Button
                title={loading ? "Creating…" : "Create circle"}
                onPress={handleCreateCircle}
                disabled={loading || !circleName.trim()}
              />
            </>
          )}
        </>
      )}

      {error && <Text style={styles.error}>{error}</Text>}

      {step !== "name" && (
        <Button
          title="Use a different name"
          color="#666"
          onPress={() => {
            setStep("name");
            setError("");
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 24,
    backgroundColor: "#fff",
  },
  title: {
    fontSize: 32,
    fontWeight: "bold",
    marginBottom: 8,
  },
  subtitle: {
    fontSize: 16,
    color: "#666",
    marginBottom: 24,
    textAlign: "center",
  },
  input: {
    width: "100%",
    height: 50,
    borderColor: "#ddd",
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    marginBottom: 12,
    fontSize: 16,
  },
  segmented: {
    flexDirection: "row",
    gap: 12,
    marginBottom: 16,
    width: "100%",
  },
  error: {
    color: "#dc2626",
    fontSize: 14,
    marginBottom: 12,
    textAlign: "center",
  },
  loading: {
    marginTop: 12,
    fontSize: 14,
    color: "#666",
  },
});
