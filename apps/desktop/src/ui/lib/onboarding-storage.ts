const ONBOARDING_COMPLETE_KEY = 'trove:onboarding-complete';

export function isOnboardingComplete(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_COMPLETE_KEY) === '1';
  } catch {
    return false;
  }
}

export function markOnboardingComplete(): void {
  try {
    localStorage.setItem(ONBOARDING_COMPLETE_KEY, '1');
  } catch {
    // ignore storage failures
  }
}
