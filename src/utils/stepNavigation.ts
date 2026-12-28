import type { LodgingMode, TabId } from '../types/optimizer';

export interface StepNavigationTarget {
  tab: TabId;
  label: string;
}

export function getNextStep(
  currentTab: TabId,
  lodgingMode: LodgingMode = 'hotel',
): StepNavigationTarget | null {
  if (currentTab === 'setup') {
    return { tab: 'compare', label: 'Next: Compare Costs' };
  }
  if (currentTab === 'compare') {
    return lodgingMode === 'family'
      ? { tab: 'summary', label: 'Next: View Summary' }
      : { tab: 'hilton', label: 'Next: Hotel & Points' };
  }
  if (currentTab === 'hilton') {
    return { tab: 'summary', label: 'Next: View Summary' };
  }
  return null;
}

export function getPrevStep(
  currentTab: TabId,
  lodgingMode: LodgingMode = 'hotel',
): StepNavigationTarget | null {
  if (currentTab === 'setup') {
    return null;
  }
  if (currentTab === 'compare') {
    return { tab: 'setup', label: 'Back' };
  }
  if (currentTab === 'hilton') {
    return { tab: 'compare', label: 'Back' };
  }
  if (currentTab === 'summary') {
    return lodgingMode === 'family'
      ? { tab: 'compare', label: 'Back' }
      : { tab: 'hilton', label: 'Back' };
  }
  return null;
}
