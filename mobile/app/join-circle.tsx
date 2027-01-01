import { useLocalSearchParams } from "expo-router";

import JoinCircleScreen from "@/features/circles/screens/JoinCircleScreen";

export default function JoinCircleRoute() {
  const { code } = useLocalSearchParams<{ code?: string }>();
  return <JoinCircleScreen initialCode={code} />;
}
