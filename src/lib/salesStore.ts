import { DEFAULT_SALES_OFFER } from './salesEngine';
import type { SalesLead, SalesOfferProfile } from './types';

const SALES_STORAGE_KEY = 'kova_sales_studio_v1';

export interface SalesWorkspaceData {
  offer: SalesOfferProfile;
  leads: SalesLead[];
}

export function loadSalesWorkspace(): SalesWorkspaceData {
  if (typeof window === 'undefined') {
    return { offer: { ...DEFAULT_SALES_OFFER }, leads: [] };
  }
  try {
    const raw = window.localStorage.getItem(SALES_STORAGE_KEY);
    if (!raw) {
      return { offer: { ...DEFAULT_SALES_OFFER }, leads: [] };
    }
    const parsed = JSON.parse(raw) as Partial<SalesWorkspaceData>;
    return {
      offer: {
        ...DEFAULT_SALES_OFFER,
        ...(parsed.offer && typeof parsed.offer === 'object' ? parsed.offer : {}),
      },
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
    };
  } catch {
    return { offer: { ...DEFAULT_SALES_OFFER }, leads: [] };
  }
}

export function saveSalesWorkspace(data: SalesWorkspaceData): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SALES_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}
