import type React from 'react';

export function fmtErr(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

const NullComp: React.FC<Record<string, unknown>> = () => null;

export const CloudAuthScreen = NullComp;
export const CloudVerifyBanner = NullComp;
export const CloudOfflineBanner = NullComp;
export const CloudTopBar = NullComp;
export const CloudEmptyDevices = NullComp;
export const AssistantDrawer = NullComp;
export const AlgoAnalyticsView = NullComp;
export const UserGuideModal = NullComp;
export const AdminSimTab = NullComp;
