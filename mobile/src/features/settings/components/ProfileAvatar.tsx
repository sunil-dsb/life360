import React, { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";

import { GLASS_PURPLE } from "@/shared/theme/glass";

type ProfileAvatarProps = {
  uri?: string | null;
  name?: string | null;
  size?: number;
};

export function ProfileAvatar({ uri, name, size = 56 }: ProfileAvatarProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const initial = (name?.trim() || "?").charAt(0).toUpperCase();
  const radius = size / 2;
  const showImage = !!uri && failedUri !== uri;

  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: radius,
        },
      ]}
    >
      {showImage ? (
        <Image
          source={{ uri: uri! }}
          style={{ width: size, height: size, borderRadius: radius }}
          onError={() => setFailedUri(uri ?? null)}
        />
      ) : (
        <Text style={[styles.initial, { fontSize: Math.round(size * 0.38) }]}>
          {initial}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: GLASS_PURPLE,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  initial: {
    color: "#FFFFFF",
    fontWeight: "700",
  },
});
