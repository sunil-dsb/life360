export interface UserIdentity {
  userId: string;
  displayName: string;
}

export interface CircleCreation {
  id: string;
  name: string;
  inviteCode: string;
}

export interface OnboardingForm {
  displayName: string;
  circleName?: string;
  inviteCode?: string;
  mode: "create" | "join";
}
