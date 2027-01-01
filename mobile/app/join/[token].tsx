import { useLocalSearchParams } from "expo-router";

import JoinCircleScreen from "@/features/circles/screens/JoinCircleScreen";

export default function JoinByTokenRoute() {
  const { token } = useLocalSearchParams<{ token: string }>();
  return <JoinCircleScreen token={token} />;
}
