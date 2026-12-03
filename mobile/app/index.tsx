import { Redirect } from "expo-router";
import { useAuthStore } from "@/features/auth/store/authStore";
import OnboardingScreen from "@/features/auth/screens/OnboardingScreen";

export default function IndexScreen() {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  if (isAuthenticated) {
    return <Redirect href="/map" />;
  }
  return <OnboardingScreen />;
}
