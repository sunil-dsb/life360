import { Redirect } from "expo-router";
import { useAuthStore } from "@/features/auth/store/authStore";
import OnboardingScreen from "@/features/auth/screens/OnboardingScreen";

export default function IndexScreen() {
  const hasCompletedOnboarding = useAuthStore((s) => s.hasCompletedOnboarding);
  if (hasCompletedOnboarding) {
    return <Redirect href="/map" />;
  }
  return <OnboardingScreen />;
}
