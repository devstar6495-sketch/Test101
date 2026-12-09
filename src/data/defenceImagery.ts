import { CapabilityDomain, CapabilityTlb, DefenceImageKey } from '../types/caat';

export const DEFENCE_IMAGERY_URL = 'https://www.defenceimagery.mod.uk/';

export interface DefenceImageAsset {
  key: DefenceImageKey;
  src: string;
  assetRef: string;
  alt: string;
  caption: string;
  branch: string;
  orientation: 'landscape' | 'portrait';
  objectPosition: string;
  bannerPosition: string;
}

/**
 * Locally bundled official UK Ministry of Defence Defence Imagery photographs
 * sourced from https://www.defenceimagery.mod.uk/ under UK MOD Crown Copyright
 * & the Open Government Licence (OGL v3).
 */
export const DEFENCE_IMAGERY: Record<DefenceImageKey, DefenceImageAsset> = {
  cyber: {
    key: 'cyber',
    src: '/src/assets/images/di_signals_cyber.jpg',
    assetRef: 'RSIGNALSHQ-OFFICIAL-20261123-41-0064.jpg',
    alt: 'Royal Signals specialist operating a ruggedised tactical laptop in a field command post',
    caption: '2 Signal Regiment · Digital & Cyber Operations',
    branch: 'Defence Digital',
    orientation: 'landscape',
    objectPosition: 'object-center',
    bannerPosition: 'object-[center_45%]',
  },
  aviation: {
    key: 'aviation',
    src: '/src/assets/images/di_merlin_air.jpg',
    assetRef: 'FLEET-20260704-XH0055-001.jpg',
    alt: 'Royal Navy Merlin Mk2 Crowsnest helicopter hovering above RNAS Culdrose airfield',
    caption: 'RNAS Culdrose · Merlin Mk2 Crowsnest',
    branch: 'Royal Navy',
    orientation: 'landscape',
    objectPosition: 'object-[center_48%]',
    bannerPosition: 'object-[center_48%]',
  },
  air: {
    key: 'air',
    src: '/src/assets/images/di_raf_air.jpg',
    assetRef: 'LTNG-20260721-0545-0055-0045.jpg',
    alt: 'Royal Air Force F-35B Lightning II aircraft banking in flight against bright overcast sky',
    caption: 'Lightning Force · F-35B Airborne Operations',
    branch: 'Royal Air Force',
    orientation: 'landscape',
    objectPosition: 'object-[center_50%]',
    bannerPosition: 'object-[center_52%]',
  },
  land: {
    key: 'land',
    src: '/src/assets/images/di_navy_exercise.jpg',
    assetRef: 'FLEET-20251007-XC0165-064.jpg',
    alt: 'UK Armed Forces Viking armoured tracked vehicle deployed on Exercise Tarasiss',
    caption: 'Exercise Tarasiss · Deployed Land Mobility',
    branch: 'British Army',
    orientation: 'landscape',
    objectPosition: 'object-[center_58%]',
    bannerPosition: 'object-[center_60%]',
  },
  maritime: {
    key: 'maritime',
    src: '/src/assets/images/di_maritime_ops.jpg',
    assetRef: 'FLEET-20260722-XN0438-032.jpg',
    alt: 'Royal Navy Type 45 Destroyer HMS Duncan (D37) underway at sea',
    caption: 'HMS Duncan (D37) · Type 45 Destroyer',
    branch: 'Royal Navy',
    orientation: 'portrait',
    objectPosition: 'object-[center_45%]',
    bannerPosition: 'object-[center_45%]',
  },
  carrier: {
    key: 'carrier',
    src: '/src/assets/images/di_royal_navy_carrier.jpg',
    assetRef: 'FLEET-20260724-ZU0213-008.jpg',
    alt: 'Royal Navy sailors aligned on the flight-deck ramp of HMS Prince of Wales',
    caption: 'HMS Prince of Wales · Carrier Strike',
    branch: 'DE&S',
    orientation: 'portrait',
    objectPosition: 'object-[center_44%]',
    bannerPosition: 'object-[center_44%]',
  },
  comms: {
    key: 'comms',
    src: '/src/assets/images/di_signals_comms.jpg',
    assetRef: 'RSIGNALSHQ-OFFICIAL-20261123-41-0066.jpg',
    alt: 'Royal Signals technician preparing fibre-optic tactical network cabling',
    caption: '2 Signal Regiment · Tactical Fibre Comms',
    branch: 'Strategic Command',
    orientation: 'portrait',
    objectPosition: 'object-[center_35%]',
    bannerPosition: 'object-[center_35%]',
  },
};

/**
 * Returns a landscape-native photograph key ideal for wide full-width header banners
 * so subjects are never cropped tightly.
 */
export function getBannerImageKeyForScope(
  tlb?: CapabilityTlb | string,
  domain?: CapabilityDomain | string
): DefenceImageKey {
  if (tlb === 'Royal Air Force' || domain === 'Air' || domain === 'Space') return 'air';
  if (tlb === 'Royal Navy' || domain === 'Maritime') return 'aviation';
  if (tlb === 'British Army' || domain === 'Land') return 'land';
  if (tlb === 'DE&S') return 'aviation';
  if (tlb === 'Strategic Command' || tlb === 'Defence Digital' || domain === 'Cyber') return 'cyber';
  if (domain === 'Corporate') return 'air';
  return 'cyber';
}

/**
 * Returns the tailored thumbnail photo for each of the 6 UK MOD Top-Level Budgets (TLBs),
 * pairing every downloaded Defence Imagery asset cleanly to its command.
 */
export const TLB_THUMBNAIL_KEY: Record<CapabilityTlb, DefenceImageKey> = {
  'Royal Navy': 'maritime',
  'British Army': 'land',
  'Royal Air Force': 'air',
  'Strategic Command': 'comms',
  'Defence Digital': 'cyber',
  'DE&S': 'carrier',
};
