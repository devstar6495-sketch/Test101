import {
  AssuranceControl,
  AttributeBreakdownRow,
  AuditLogEntry,
  CapabilityCriticality,
  CapabilityDomain,
  CapabilityTlb,
  CapabilityWorkspace,
  ClassificationTier,
  ControlStatus,
  HostingModel,
  LifecycleStage,
  MigrationBreakdownRow,
  MigrationState,
  PortfolioFilters,
  PortfolioPrinciplePoint,
  PortfolioSummary,
  PrincipleScoreMap,
  RiskException,
  SoaReadinessState,
  SroBreakdownRow,
  StakeholderRole,
  SupplierTier,
  SyntheticCapabilityRecord,
  TimeRange,
  TlbBreakdownRow,
  VulnerabilityFinding,
  VulnerabilityPoint,
  VulnerabilitySeverity,
  VulnerabilitySource,
} from '../types/caat';
import {
  INITIAL_RMADS_MAPPINGS,
  INITIAL_WORKSPACES,
  PRINCIPLE_TEMPLATES,
  TODAY_ISO,
} from './caatSeed';
import { getBannerImageKeyForScope, TLB_THUMBNAIL_KEY } from './defenceImagery';
import {
  computeDriftAlerts,
  computeOverallMaturity,
  computePrincipleMaturity,
  filterVulnerabilitySeries,
  roundTo,
} from '../utils/maturityCalc';
import { escapeCsvCell } from '../utils/rmadsMapper';

export const TOTAL_SYNTHETIC_CAPABILITIES = 1000;

export const CAPABILITY_TLBS: CapabilityTlb[] = [
  'Royal Navy',
  'British Army',
  'Royal Air Force',
  'Strategic Command',
  'Defence Digital',
  'DE&S',
];

export const CAPABILITY_DOMAINS: CapabilityDomain[] = [
  'Maritime',
  'Land',
  'Air',
  'Space',
  'Cyber',
  'Corporate',
];

export const LIFECYCLE_STAGES: LifecycleStage[] = [
  'Discovery',
  'Alpha',
  'Beta',
  'Live',
  'Retiring',
];

export const HOSTING_MODELS: HostingModel[] = [
  'MODCloud',
  'MoDNet On-Prem',
  'Crown Sovereign',
  'Deployed Tactical',
  'Hybrid SaaS',
];

export const MIGRATION_STATES: MigrationState[] = [
  'CAAT Native',
  'Migrated from RMADS',
  'In Migration',
  'Legacy RMADS',
];

export const SUPPLIER_TIERS: SupplierTier[] = [
  'Internal MOD',
  'Tier 1 Partner',
  'Tier 2 Partner',
  'SME Sovereign',
];

export const CRITICALITY_TIERS: CapabilityCriticality[] = [
  'Tier 1 Mission Critical',
  'Tier 2 Operational',
  'Tier 3 Business',
];

export const READINESS_STATES: SoaReadinessState[] = [
  'Ready for SRO Sign-Off',
  'Pending Assurance Review',
  'Remediation Required',
];

export const DEFAULT_PORTFOLIO_FILTERS: PortfolioFilters = {
  search: '',
  tlb: 'all',
  domain: 'all',
  stage: 'all',
  migration: 'all',
  classification: 'all',
  readiness: 'all',
  hosting: 'all',
  criticality: 'all',
  onlySlaBreach: false,
  onlyOverdue: false,
  onlyStaleEvidence: false,
  onlyExpiringWaivers: false,
};

export interface TlbProfileMeta {
  shortCode: string;
  slug: string;
  hq: string;
  commandLead: string;
  mandate: string;
}

export const TLB_PROFILES: Record<CapabilityTlb, TlbProfileMeta> = {
  'Royal Navy': {
    shortCode: 'RN',
    slug: 'royal-navy',
    hq: 'Navy Command HQ · Portsmouth',
    commandLead: 'Fleet Cyber Assurance Director',
    mandate:
      'Maritime force generation, Carrier Strike Group digital infrastructure, dockyard logistics, and afloat/ashore Secure by Design governance.',
  },
  'British Army': {
    shortCode: 'BA',
    slug: 'british-army',
    hq: 'Army HQ · Andover',
    commandLead: 'Land Cyber & C4ISR Assurance Lead',
    mandate:
      'Deployed battlegroup tactical communications, mounted/dismounted C2 platforms, garrison infrastructure, and expeditionary readiness telemetry.',
  },
  'Royal Air Force': {
    shortCode: 'RAF',
    slug: 'royal-air-force',
    hq: 'HQ Air Command · RAF High Wycombe',
    commandLead: 'Air & Space Information Assurance Lead',
    mandate:
      'Combat air mission support, airfield operations, avionics diagnostics, sortie planning capabilities, and UK air-space integration.',
  },
  'Strategic Command': {
    shortCode: 'SC',
    slug: 'strategic-command',
    hq: 'Northwood HQ · Middlesex',
    commandLead: 'Joint Cyber & Space Risk Director',
    mandate:
      'Multi-domain integration, joint intelligence & communications gateways, sovereign satellite groundsegments, and coalition interoperability.',
  },
  'Defence Digital': {
    shortCode: 'DD',
    slug: 'defence-digital',
    hq: 'MOD Corsham · Wiltshire',
    commandLead: 'Chief Information Security Officer (CISO)',
    mandate:
      'Core enterprise infrastructure, MODCloud & Crown Sovereign hosting, Defence Identity Federation, MoDNet gateways, and MOD SOC telemetry.',
  },
  'DE&S': {
    shortCode: 'DES',
    slug: 'des',
    hq: 'MOD Abbey Wood · Bristol',
    commandLead: 'Equipment & Support Cyber Assurance Lead',
    mandate:
      'Defence procurement, Tier-1/Tier-2 supply chain cyber compliance (DEFSTAN 05-138 / DCPP), through-life support tooling, and inventory ledgers.',
  },
};

export function isValidCapabilityTlb(value: string | null | undefined): value is CapabilityTlb {
  if (!value) return false;
  return (CAPABILITY_TLBS as string[]).includes(value);
}

/**
 * Deterministic Mulberry32 PRNG ensuring reproducible synthetic records across runs.
 */
function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted<T>(rng: () => number, items: readonly [T, number][]): T {
  const total = items.reduce((acc, [, w]) => acc + w, 0);
  let r = rng() * total;
  for (const [value, weight] of items) {
    r -= weight;
    if (r <= 0) return value;
  }
  return items[items.length - 1][0];
}

function pickOne<T>(rng: () => number, items: readonly T[]): T {
  return items[Math.floor(rng() * items.length)];
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function formatOffsetDate(daysAgo: number): string {
  const baseMs = Date.parse(TODAY_ISO);
  const dt = new Date(baseMs - daysAgo * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

const TLB_WEIGHTS: readonly [CapabilityTlb, number][] = [
  ['Defence Digital', 22],
  ['Royal Navy', 18],
  ['British Army', 18],
  ['Royal Air Force', 16],
  ['Strategic Command', 14],
  ['DE&S', 12],
];

const TLB_CODE: Record<CapabilityTlb, string> = {
  'Royal Navy': 'RN',
  'British Army': 'BA',
  'Royal Air Force': 'RAF',
  'Strategic Command': 'SC',
  'Defence Digital': 'DD',
  'DE&S': 'DES',
};

const TLB_DOMAIN_WEIGHTS: Record<CapabilityTlb, readonly [CapabilityDomain, number][]> = {
  'Royal Navy': [
    ['Maritime', 62],
    ['Air', 12],
    ['Cyber', 12],
    ['Land', 4],
    ['Space', 2],
    ['Corporate', 8],
  ],
  'British Army': [
    ['Land', 64],
    ['Cyber', 15],
    ['Air', 5],
    ['Corporate', 10],
    ['Space', 4],
    ['Maritime', 2],
  ],
  'Royal Air Force': [
    ['Air', 58],
    ['Space', 18],
    ['Cyber', 14],
    ['Corporate', 8],
    ['Land', 2],
  ],
  'Strategic Command': [
    ['Cyber', 42],
    ['Space', 18],
    ['Maritime', 10],
    ['Land', 10],
    ['Air', 10],
    ['Corporate', 10],
  ],
  'Defence Digital': [
    ['Cyber', 46],
    ['Corporate', 34],
    ['Space', 6],
    ['Maritime', 5],
    ['Land', 5],
    ['Air', 4],
  ],
  'DE&S': [
    ['Corporate', 32],
    ['Maritime', 22],
    ['Land', 20],
    ['Air', 18],
    ['Cyber', 8],
  ],
};

const DOMAIN_PREFIXES: Record<CapabilityDomain, readonly string[]> = {
  Maritime: [
    'Fleet',
    'Naval',
    'Dockyard',
    'Subsurface',
    'Carrier',
    'Hydrographic',
    'Maritime',
    'Coastal',
    'Amphibious',
    'Port',
  ],
  Land: [
    'Armoured',
    'Brigade',
    'Battlegroup',
    'Artillery',
    'Field',
    'Garrison',
    'Expeditionary',
    'Mounted',
    'Tactical',
    'Infantry',
  ],
  Air: [
    'Airfield',
    'Sortie',
    'Squadron',
    'Lightning',
    'Typhoon',
    'Airspace',
    'Avionics',
    'Flightline',
    'Rotorcraft',
    'Airtanker',
  ],
  Space: [
    'Orbital',
    'Skynet',
    'SatCom',
    'Telemetry',
    'Downlink',
    'Ephemeris',
    'constellation',
    'GNSS',
    'Groundstation',
    'Launch',
  ].map((s) => s.charAt(0).toUpperCase() + s.slice(1)),
  Cyber: [
    'Joint',
    'Sovereign',
    'Zero-Trust',
    'MoDNet',
    'SOC',
    'Cryptographic',
    'Identity',
    'Cross-Domain',
    'Enclave',
    'Bastion',
  ],
  Corporate: [
    'Enterprise',
    'Defence',
    'Commercial',
    'Estates',
    'Personnel',
    'Procurement',
    'Supply',
    'Training',
    'Medical',
    'Finance',
  ],
};

const CAPABILITY_CORES = [
  'Logistics',
  'Telemetry',
  'Manifest',
  'Command',
  'Comms',
  'Intelligence',
  'Planning',
  'Inventory',
  'Readiness',
  'Maintenance',
  'Scheduling',
  'Situational',
  'Assurance',
  'Provisioning',
  'Routing',
  'Federation',
  'Diagnostics',
  'Ordnance',
  'Fuels',
  'Sensor',
  'Dispatch',
  'Analytics',
  'Compliance',
  'Navigation',
  'Messaging',
  'Directory',
  'Archive',
  'Workflow',
  'Incident',
  'Asset',
] as const;

const CAPABILITY_SUFFIXES = [
  'Platform',
  'Portal',
  'Gateway',
  'Hub',
  'Core',
  'Engine',
  'Service',
  'Broker',
  'Register',
  'Suite',
  'Mesh',
  'Node',
  'Bridge',
  'Console',
  'Exchange',
  'Tracker',
  'Bus',
  'Relay',
  'Vault',
  'Ledger',
] as const;

const SRO_NAMES = [
  'Cdre. J. Aldridge',
  'Air Cdre. R. Finch',
  'Brig. A. Montgomery',
  'G. Whitaker (SCS2)',
  'RAdm. S. Holloway',
  'Maj Gen. P. Kemp',
  'AVM C. Beaumont',
  'Dr. H. Singh (SCS1)',
  'E. Gallagher (SCS1)',
  'Cdre. M. Pritchard',
  'Brig. F. MacAllister',
  'Air Cdre. N. Osei',
  'K. Reynolds (SCS2)',
  'V. Patel (SCS1)',
  'Cdre. T. Hargrave',
  'Brig. L. Bennett',
] as const;

const OWNER_NAMES = [
  'H. Vance',
  'T. Mensah',
  'C. Henderson',
  'M. Patel',
  'R. Okafor',
  'D. Chen',
  'S. Kowalski',
  'A. MacLeod',
  'J. Brooks',
  'L. Gallagher',
  'P. Davies',
  'N. Fraser',
  'O. Hughes',
  'F. Brennan',
  'B. Clarke',
  'I. Ahmed',
  'W. Grant',
  'Z. Hussain',
  'C. Murphy',
  'G. Robertson',
  'K. Foster',
  'E. Morris',
  'R. Evans',
  'D. Walsh',
] as const;

const ASSURANCE_LEADS = [
  'E. Thornton',
  'N. Fraser',
  'M. Reid',
  'A. Kaur',
  'J. Palmer',
  'S. Griffiths',
  'T. Barton',
  'H. Lawson',
  'C. Doyle',
  'P. Chapman',
  'L. Fletcher',
  'D. Murray',
] as const;

const PRINCIPLE_KEYS: (keyof PrincipleScoreMap)[] = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

// Seasonal burn-down multipliers ending at 1.00 in Dec so Dec exactly equals live filtered totals
const CRIT_CURVE = [1.82, 1.71, 1.59, 1.52, 1.41, 1.33, 1.25, 1.19, 1.16, 1.09, 1.04, 1.0];
const HIGH_CURVE = [1.62, 1.54, 1.47, 1.42, 1.35, 1.29, 1.24, 1.18, 1.13, 1.08, 1.03, 1.0];
const MED_CURVE = [1.38, 1.34, 1.3, 1.27, 1.23, 1.19, 1.16, 1.12, 1.09, 1.06, 1.02, 1.0];
const LOW_CURVE = [1.28, 1.25, 1.23, 1.2, 1.18, 1.15, 1.13, 1.1, 1.08, 1.05, 1.02, 1.0];
const MTTR_CURVE = [1.56, 1.49, 1.42, 1.37, 1.31, 1.26, 1.21, 1.16, 1.11, 1.07, 1.03, 1.0];

function buildFlagshipRecord(
  index: number,
  tlb: CapabilityTlb,
  domain: CapabilityDomain,
  hostingModel: HostingModel,
  migrationState: MigrationState,
  supplierTier: SupplierTier,
  criticality: CapabilityCriticality,
  assuranceLead: string,
  siemConnected: boolean,
  ciCdIntegrated: boolean,
  dcppVerified: boolean
): SyntheticCapabilityRecord {
  const ws = INITIAL_WORKSPACES[index];
  const summary = computeOverallMaturity(ws.principles);
  const drift = computeDriftAlerts(ws.principles, ws.findings, ws.exceptions, TODAY_ISO);
  const lastSeries = ws.vulnerabilitySeries[ws.vulnerabilitySeries.length - 1];

  const scores: PrincipleScoreMap = {
    p1: computePrincipleMaturity(ws.principles[0].controls),
    p2: computePrincipleMaturity(ws.principles[1].controls),
    p3: computePrincipleMaturity(ws.principles[2].controls),
    p4: computePrincipleMaturity(ws.principles[3].controls),
    p5: computePrincipleMaturity(ws.principles[4].controls),
    p6: computePrincipleMaturity(ws.principles[5].controls),
    p7: computePrincipleMaturity(ws.principles[6].controls),
  };

  const priorScores: PrincipleScoreMap = {
    p1: ws.principles[0].priorQuarterLevel,
    p2: ws.principles[1].priorQuarterLevel,
    p3: ws.principles[2].priorQuarterLevel,
    p4: ws.principles[3].priorQuarterLevel,
    p5: ws.principles[4].priorQuarterLevel,
    p6: ws.principles[5].priorQuarterLevel,
    p7: ws.principles[6].priorQuarterLevel,
  };

  const openCritical = ws.findings.filter(
    (f) => f.severity === 'Critical' && (f.status === 'Open' || f.status === 'In Progress')
  ).length;
  const openHigh = ws.findings.filter(
    (f) => f.severity === 'High' && (f.status === 'Open' || f.status === 'In Progress')
  ).length;
  const openMedium = ws.findings.filter(
    (f) => f.severity === 'Medium' && (f.status === 'Open' || f.status === 'In Progress')
  ).length;
  const openLow = ws.findings.filter(
    (f) => f.severity === 'Low' && (f.status === 'Open' || f.status === 'In Progress')
  ).length;

  const activeExceptions = ws.exceptions.filter(
    (e) => e.status === 'Approved' || e.status === 'Pending'
  ).length;

  const latestSoa = ws.statements[0];

  return {
    id: ws.meta.id,
    code: `CAP-${String(index + 1).padStart(4, '0')}`,
    name: ws.meta.name,
    description: ws.meta.description,
    tlb,
    domain,
    classification: ws.meta.classification,
    lifecycleStage: ws.meta.lifecycleStage,
    hostingModel,
    migrationState,
    legacyRmadsId: ws.meta.legacyRmadsId,
    supplierTier,
    supplierScoped: true,
    sroName: ws.meta.sroName,
    systemOwnerName: ws.meta.systemOwnerName,
    assuranceLead,
    criticality,
    principleScores: scores,
    priorPrincipleScores: priorScores,
    targetMaturity: summary.targetScore,
    overallMaturity: summary.overallScore,
    priorMaturity: summary.priorQuarterScore,
    compliancePercent: summary.compliancePercent,
    totalControls: summary.totalControls,
    compliantControls: summary.compliantControls,
    overdueControls: summary.overdueControls,
    actionNeededControls: summary.actionNeededControls,
    inReviewControls: summary.inReviewControls,
    staleEvidenceCount: summary.staleEvidenceCount,
    openCritical,
    openHigh,
    openMedium,
    openLow,
    slaBreaches: drift.slaBreachedFindings,
    mttrDays: lastSeries.mttrDays,
    remediatedLast30d: lastSeries.remediated,
    newLast30d: lastSeries.newFindings,
    activeExceptions,
    expiringExceptions: drift.expiringExceptions,
    lastSoaQuarter: latestSoa?.quarter ?? 'Q3 2026',
    lastSoaDate: latestSoa?.endorsedAt ?? '2026-09-25',
    soaReadiness: summary.readinessState,
    lastAssessedDate: '2026-12-06',
    evidenceCoveragePct: index === 2 ? 98 : index === 0 ? 89 : 78,
    ciCdIntegrated,
    siemConnected,
    dcppVerified,
    imageKey: getBannerImageKeyForScope(tlb, domain),
    isFlagship: true,
  };
}

/**
 * Generates the deterministic 1,000-capability UK MOD synthetic estate database.
 */
export function generateSyntheticCapabilities(
  count: number = TOTAL_SYNTHETIC_CAPABILITIES,
  seed: number = 20261208
): SyntheticCapabilityRecord[] {
  const rng = createMulberry32(seed);
  const usedNames = new Set<string>();
  const records: SyntheticCapabilityRecord[] = [];

  // Anchor first 3 capabilities to the rich flagship workspaces
  if (count >= 1) {
    const f0 = buildFlagshipRecord(
      0,
      'Royal Navy',
      'Maritime',
      'MODCloud',
      'Migrated from RMADS',
      'Tier 1 Partner',
      'Tier 1 Mission Critical',
      'E. Thornton',
      true,
      true,
      false
    );
    records.push(f0);
    usedNames.add(f0.name);
  }
  if (count >= 2) {
    const f1 = buildFlagshipRecord(
      1,
      'Strategic Command',
      'Cyber',
      'Deployed Tactical',
      'In Migration',
      'Tier 1 Partner',
      'Tier 1 Mission Critical',
      'N. Fraser',
      true,
      true,
      false
    );
    records.push(f1);
    usedNames.add(f1.name);
  }
  if (count >= 3) {
    const f2 = buildFlagshipRecord(
      2,
      'Defence Digital',
      'Cyber',
      'Crown Sovereign',
      'CAAT Native',
      'Internal MOD',
      'Tier 1 Mission Critical',
      'M. Reid',
      true,
      true,
      true
    );
    records.push(f2);
    usedNames.add(f2.name);
  }

  for (let i = records.length; i < count; i += 1) {
    const num = i + 1;
    const code = `CAP-${String(num).padStart(4, '0')}`;
    const tlb = pickWeighted(rng, TLB_WEIGHTS);
    const domain = pickWeighted(rng, TLB_DOMAIN_WEIGHTS[tlb]);

    const lifecycleStage = pickWeighted<LifecycleStage>(rng, [
      ['Live', 54],
      ['Beta', 18],
      ['Alpha', 11],
      ['Discovery', 7],
      ['Retiring', 10],
    ]);

    const hostingModel = pickWeighted<HostingModel>(rng, [
      ['MODCloud', 34],
      ['MoDNet On-Prem', 26],
      ['Crown Sovereign', 18],
      ['Deployed Tactical', 12],
      ['Hybrid SaaS', 10],
    ]);

    const migrationState = pickWeighted<MigrationState>(
      rng,
      lifecycleStage === 'Discovery' || lifecycleStage === 'Alpha'
        ? [
            ['CAAT Native', 72],
            ['In Migration', 18],
            ['Migrated from RMADS', 8],
            ['Legacy RMADS', 2],
          ]
        : lifecycleStage === 'Retiring'
          ? [
              ['Legacy RMADS', 54],
              ['In Migration', 24],
              ['Migrated from RMADS', 18],
              ['CAAT Native', 4],
            ]
          : [
              ['Migrated from RMADS', 34],
              ['CAAT Native', 28],
              ['In Migration', 23],
              ['Legacy RMADS', 15],
            ]
    );

    const classification: ClassificationTier =
      domain === 'Cyber' || domain === 'Space' || hostingModel === 'Deployed Tactical'
        ? rng() < 0.72
          ? 'OFFICIAL-SENSITIVE'
          : 'OFFICIAL'
        : rng() < 0.48
          ? 'OFFICIAL-SENSITIVE'
          : 'OFFICIAL';

    const supplierTier = pickWeighted<SupplierTier>(rng, [
      ['Internal MOD', 32],
      ['Tier 1 Partner', 34],
      ['Tier 2 Partner', 22],
      ['SME Sovereign', 12],
    ]);

    const supplierScoped =
      supplierTier !== 'Internal MOD' && (supplierTier === 'Tier 1 Partner' ? rng() < 0.45 : rng() < 0.34);

    const criticality = pickWeighted<CapabilityCriticality>(rng, [
      ['Tier 1 Mission Critical', 24],
      ['Tier 2 Operational', 48],
      ['Tier 3 Business', 28],
    ]);

    // Build realistic unique capability name
    const prefixes = DOMAIN_PREFIXES[domain];
    let name = '';
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const candidate = `${pickOne(rng, prefixes)} ${pickOne(rng, CAPABILITY_CORES)} ${pickOne(rng, CAPABILITY_SUFFIXES)}`;
      if (!usedNames.has(candidate)) {
        name = candidate;
        break;
      }
    }
    if (!name) {
      const mk = `Mk${(num % 6) + 1}`;
      name = `${pickOne(rng, prefixes)} ${pickOne(rng, CAPABILITY_CORES)} ${pickOne(rng, CAPABILITY_SUFFIXES)} ${mk}`;
      if (usedNames.has(name)) {
        name = `${name} (${code})`;
      }
    }
    usedNames.add(name);

    // Correlated maturity baseline so slicing reveals realistic MOD estate patterns
    let baseMat = 3.05;
    if (migrationState === 'CAAT Native') baseMat += 0.52;
    else if (migrationState === 'Migrated from RMADS') baseMat += 0.22;
    else if (migrationState === 'In Migration') baseMat -= 0.14;
    else baseMat -= 0.56;

    if (hostingModel === 'MODCloud' || hostingModel === 'Crown Sovereign') baseMat += 0.24;
    else if (hostingModel === 'MoDNet On-Prem') baseMat -= 0.18;
    else if (hostingModel === 'Deployed Tactical') baseMat -= 0.08;

    if (lifecycleStage === 'Live') baseMat += 0.14;
    else if (lifecycleStage === 'Discovery') baseMat -= 0.35;
    else if (lifecycleStage === 'Retiring') baseMat -= 0.42;

    if (criticality === 'Tier 1 Mission Critical') baseMat += 0.12;
    if (tlb === 'Defence Digital') baseMat += 0.14;
    else if (tlb === 'DE&S') baseMat -= 0.06;

    const jitter = (rng() - 0.5) * 0.9;
    const capabilityMean = clamp(baseMat + jitter, 1.35, 4.72);

    // Principle offsets reflect typical real-world MOD patterns (P4 stronger, P5 supply chain lags slightly)
    const offsets: PrincipleScoreMap = {
      p1: 0.08,
      p2: -0.04,
      p3: 0.02,
      p4: 0.26,
      p5: -0.34,
      p6: 0.09,
      p7: -0.05,
    };

    const principleScores: PrincipleScoreMap = {
      p1: roundTo(clamp(capabilityMean + offsets.p1 + (rng() - 0.5) * 0.75, 1.0, 5.0), 2),
      p2: roundTo(clamp(capabilityMean + offsets.p2 + (rng() - 0.5) * 0.75, 1.0, 5.0), 2),
      p3: roundTo(clamp(capabilityMean + offsets.p3 + (rng() - 0.5) * 0.75, 1.0, 5.0), 2),
      p4: roundTo(clamp(capabilityMean + offsets.p4 + (rng() - 0.5) * 0.65, 1.0, 5.0), 2),
      p5: roundTo(clamp(capabilityMean + offsets.p5 + (rng() - 0.5) * 0.85, 1.0, 5.0), 2),
      p6: roundTo(clamp(capabilityMean + offsets.p6 + (rng() - 0.5) * 0.75, 1.0, 5.0), 2),
      p7: roundTo(clamp(capabilityMean + offsets.p7 + (rng() - 0.5) * 0.75, 1.0, 5.0), 2),
    };

    const qoqTrend =
      migrationState === 'Legacy RMADS' || lifecycleStage === 'Retiring'
        ? (rng() - 0.52) * 0.26
        : 0.08 + rng() * 0.34;

    const priorPrincipleScores: PrincipleScoreMap = {
      p1: roundTo(clamp(principleScores.p1 - qoqTrend + (rng() - 0.5) * 0.22, 1.0, 5.0), 2),
      p2: roundTo(clamp(principleScores.p2 - qoqTrend + (rng() - 0.5) * 0.22, 1.0, 5.0), 2),
      p3: roundTo(clamp(principleScores.p3 - qoqTrend + (rng() - 0.5) * 0.22, 1.0, 5.0), 2),
      p4: roundTo(clamp(principleScores.p4 - qoqTrend + (rng() - 0.5) * 0.22, 1.0, 5.0), 2),
      p5: roundTo(clamp(principleScores.p5 - qoqTrend + (rng() - 0.5) * 0.22, 1.0, 5.0), 2),
      p6: roundTo(clamp(principleScores.p6 - qoqTrend + (rng() - 0.5) * 0.22, 1.0, 5.0), 2),
      p7: roundTo(clamp(principleScores.p7 - qoqTrend + (rng() - 0.5) * 0.22, 1.0, 5.0), 2),
    };

    const overallMaturity = roundTo(
      PRINCIPLE_KEYS.reduce((s, k) => s + principleScores[k], 0) / 7,
      2
    );
    const priorMaturity = roundTo(
      PRINCIPLE_KEYS.reduce((s, k) => s + priorPrincipleScores[k], 0) / 7,
      2
    );

    const targetMaturity =
      criticality === 'Tier 1 Mission Critical'
        ? 4.0
        : criticality === 'Tier 2 Operational'
          ? 3.71
          : 3.29;

    // 14 controls per capability (2 per SbD principle) matching the single-capability CAAT control register
    const totalControls = 14;
    const rawCompRatio = clamp(
      (overallMaturity - 1.0) / Math.max(1.8, targetMaturity - 0.65) + (rng() - 0.5) * 0.16,
      0.14,
      1.0
    );
    const compliantControls = Math.round(rawCompRatio * totalControls);
    const remaining = totalControls - compliantControls;

    let overdueControls = 0;
    let actionNeededControls = 0;
    let inReviewControls = 0;

    if (remaining > 0) {
      const overdueChance =
        overallMaturity < 2.6 ? 0.42 : overallMaturity < 3.4 ? 0.22 : 0.07;
      for (let c = 0; c < remaining; c += 1) {
        const roll = rng();
        if (roll < overdueChance) overdueControls += 1;
        else if (roll < overdueChance + 0.34) actionNeededControls += 1;
        else inReviewControls += 1;
      }
    }

    const compliancePercent = Math.round((compliantControls / totalControls) * 100);

    let soaReadiness: SoaReadinessState = 'Ready for SRO Sign-Off';
    if (overdueControls > 0 || actionNeededControls >= 2) {
      soaReadiness = 'Remediation Required';
    } else if (inReviewControls > 0 || actionNeededControls > 0) {
      soaReadiness = 'Pending Assurance Review';
    }

    const staleEvidenceCount =
      overdueControls +
      (migrationState === 'Legacy RMADS' ? Math.floor(rng() * 3) + 1 : rng() < 0.28 ? 1 : 0);

    // Vulnerabilities inversely correlated with maturity & P6
    const riskPressure = clamp(4.6 - principleScores.p6, 0.25, 3.6);
    const openCritical =
      overallMaturity >= 4.0
        ? rng() < 0.05
          ? 1
          : 0
        : Math.max(0, Math.floor(rng() * riskPressure * 0.9));
    const openHigh = Math.max(
      0,
      Math.round(rng() * riskPressure * (criticality === 'Tier 1 Mission Critical' ? 3.2 : 2.5))
    );
    const openMedium = Math.max(1, Math.round((2 + rng() * 11) * (riskPressure * 0.65)));
    const openLow = Math.max(2, Math.round((4 + rng() * 18) * (riskPressure * 0.6)));

    const slaBreaches =
      openCritical + openHigh === 0
        ? 0
        : clamp(
            Math.floor((openCritical * 0.65 + openHigh * 0.16) * (0.4 + rng() * 0.9)),
            0,
            openCritical + openHigh
          );

    const mttrDays = roundTo(
      clamp(4.2 + (4.5 - overallMaturity) * 6.4 + (rng() - 0.5) * 4.5, 2.8, 38.5),
      1
    );

    const newLast30d = Math.max(2, Math.round((openCritical + openHigh) * 1.4 + rng() * 14));
    const remediatedLast30d = Math.max(
      1,
      Math.round(newLast30d * (overallMaturity >= 3.2 ? 1.05 + rng() * 0.25 : 0.78 + rng() * 0.28))
    );

    const activeExceptions =
      soaReadiness === 'Ready for SRO Sign-Off'
        ? rng() < 0.22
          ? 1
          : 0
        : Math.floor(rng() * (migrationState === 'Legacy RMADS' ? 4 : 3));
    const expiringExceptions =
      activeExceptions > 0 && rng() < 0.24 ? Math.min(activeExceptions, 1) : 0;

    const rmadsYear = 2020 + (num % 6);
    const legacyRmadsId =
      migrationState === 'CAAT Native'
        ? `CAAT-${TLB_CODE[tlb]}-${2024 + (num % 3)}-${String(num).padStart(4, '0')}`
        : `RMADS-${TLB_CODE[tlb]}-${rmadsYear}-${String((num * 7) % 999).padStart(3, '0')}`;

    const lastSoaQuarter =
      overallMaturity >= 3.3
        ? 'Q3 2026'
        : rng() < 0.55
          ? 'Q3 2026'
          : rng() < 0.75
            ? 'Q2 2026'
            : 'Q1 2026';
    const lastSoaDate =
      lastSoaQuarter === 'Q3 2026'
        ? formatOffsetDate(68 + Math.floor(rng() * 24))
        : lastSoaQuarter === 'Q2 2026'
          ? formatOffsetDate(155 + Math.floor(rng() * 28))
          : formatOffsetDate(245 + Math.floor(rng() * 30));

    const ciCdIntegrated =
      hostingModel === 'MODCloud' || hostingModel === 'Crown Sovereign'
        ? rng() < 0.84
        : rng() < 0.46;
    const siemConnected =
      principleScores.p7 >= 3.0 ? rng() < 0.88 : rng() < 0.52;
    const dcppVerified =
      supplierTier === 'Internal MOD' ? true : principleScores.p5 >= 3.0 ? rng() < 0.82 : rng() < 0.38;

    const evidenceCoveragePct = Math.round(
      clamp(compliancePercent * 0.72 + (ciCdIntegrated ? 14 : 4) + rng() * 16, 28, 100)
    );

    records.push({
      id: `cap-${String(num).padStart(4, '0')}`,
      code,
      name,
      description: `${tlb} ${domain.toLowerCase()} capability hosted on ${hostingModel} supporting ${criticality.toLowerCase()} delivery.`,
      tlb,
      domain,
      classification,
      lifecycleStage,
      hostingModel,
      migrationState,
      legacyRmadsId,
      supplierTier,
      supplierScoped,
      sroName: pickOne(rng, SRO_NAMES),
      systemOwnerName: pickOne(rng, OWNER_NAMES),
      assuranceLead: pickOne(rng, ASSURANCE_LEADS),
      criticality,
      principleScores,
      priorPrincipleScores,
      targetMaturity,
      overallMaturity,
      priorMaturity,
      compliancePercent,
      totalControls,
      compliantControls,
      overdueControls,
      actionNeededControls,
      inReviewControls,
      staleEvidenceCount,
      openCritical,
      openHigh,
      openMedium,
      openLow,
      slaBreaches,
      mttrDays,
      remediatedLast30d,
      newLast30d,
      activeExceptions,
      expiringExceptions,
      lastSoaQuarter,
      lastSoaDate,
      soaReadiness,
      lastAssessedDate: formatOffsetDate(1 + Math.floor(rng() * (staleEvidenceCount > 1 ? 85 : 34))),
      evidenceCoveragePct,
      ciCdIntegrated,
      siemConnected,
      dcppVerified,
      imageKey: getBannerImageKeyForScope(tlb, domain),
      isFlagship: false,
    });
  }

  return records;
}

/** Singleton deterministic 1,000-capability estate database used across the portal. */
export const SYNTHETIC_CAPABILITIES: SyntheticCapabilityRecord[] = generateSyntheticCapabilities(
  TOTAL_SYNTHETIC_CAPABILITIES,
  20261208
);

export const SYNTHETIC_CAPABILITIES_BY_ID: Record<string, SyntheticCapabilityRecord> =
  Object.fromEntries(SYNTHETIC_CAPABILITIES.map((c) => [c.id, c]));

/**
 * Filters the 1,000-capability dataset applying RBAC role isolation first
 * (External Suppliers only see capabilities scoped to their partner packages).
 */
export function filterSyntheticCapabilities(
  capabilities: SyntheticCapabilityRecord[],
  filters: PortfolioFilters,
  activeRole: StakeholderRole
): SyntheticCapabilityRecord[] {
  const q = filters.search.trim().toLowerCase();
  return capabilities.filter((cap) => {
    if (activeRole === 'supplier' && !cap.supplierScoped) return false;
    if (filters.tlb !== 'all' && cap.tlb !== filters.tlb) return false;
    if (filters.domain !== 'all' && cap.domain !== filters.domain) return false;
    if (filters.stage !== 'all' && cap.lifecycleStage !== filters.stage) return false;
    if (filters.migration !== 'all' && cap.migrationState !== filters.migration) return false;
    if (filters.classification !== 'all' && cap.classification !== filters.classification)
      return false;
    if (filters.readiness !== 'all' && cap.soaReadiness !== filters.readiness) return false;
    if (filters.hosting !== 'all' && cap.hostingModel !== filters.hosting) return false;
    if (filters.criticality !== 'all' && cap.criticality !== filters.criticality) return false;
    if (filters.onlySlaBreach && cap.slaBreaches === 0) return false;
    if (filters.onlyOverdue && cap.overdueControls === 0) return false;
    if (filters.onlyStaleEvidence && cap.staleEvidenceCount === 0) return false;
    if (filters.onlyExpiringWaivers && cap.expiringExceptions === 0) return false;
    if (q) {
      const hit =
        cap.code.toLowerCase().includes(q) ||
        cap.name.toLowerCase().includes(q) ||
        cap.tlb.toLowerCase().includes(q) ||
        cap.domain.toLowerCase().includes(q) ||
        cap.sroName.toLowerCase().includes(q) ||
        cap.systemOwnerName.toLowerCase().includes(q) ||
        cap.legacyRmadsId.toLowerCase().includes(q) ||
        cap.hostingModel.toLowerCase().includes(q);
      if (!hit) return false;
    }
    return true;
  });
}

export function countActivePortfolioFilters(filters: PortfolioFilters): number {
  let n = 0;
  if (filters.search.trim()) n += 1;
  if (filters.tlb !== 'all') n += 1;
  if (filters.domain !== 'all') n += 1;
  if (filters.stage !== 'all') n += 1;
  if (filters.migration !== 'all') n += 1;
  if (filters.classification !== 'all') n += 1;
  if (filters.readiness !== 'all') n += 1;
  if (filters.hosting !== 'all') n += 1;
  if (filters.criticality !== 'all') n += 1;
  if (filters.onlySlaBreach) n += 1;
  if (filters.onlyOverdue) n += 1;
  if (filters.onlyStaleEvidence) n += 1;
  if (filters.onlyExpiringWaivers) n += 1;
  return n;
}

export function aggregatePortfolioSummary(
  capabilities: SyntheticCapabilityRecord[]
): PortfolioSummary {
  const n = capabilities.length;
  if (n === 0) {
    return {
      capabilityCount: 0,
      meanMaturity: 0,
      meanTarget: 0,
      meanPrior: 0,
      quarterDelta: 0,
      gapToTarget: 0,
      totalControls: 0,
      compliantControls: 0,
      overdueControls: 0,
      actionNeededControls: 0,
      inReviewControls: 0,
      staleEvidenceCount: 0,
      compliancePercent: 0,
      openCritical: 0,
      openHigh: 0,
      openCriticalHigh: 0,
      openMedium: 0,
      openLow: 0,
      slaBreaches: 0,
      avgMttrDays: 0,
      activeExceptions: 0,
      expiringExceptions: 0,
      readyCount: 0,
      pendingCount: 0,
      remediationCount: 0,
      siemConnectedPct: 0,
      ciCdIntegratedPct: 0,
      dcppVerifiedPct: 0,
      caatTransitionedPct: 0,
    };
  }

  let sumMat = 0;
  let sumTarget = 0;
  let sumPrior = 0;
  let totalControls = 0;
  let compliantControls = 0;
  let overdueControls = 0;
  let actionNeededControls = 0;
  let inReviewControls = 0;
  let staleEvidenceCount = 0;
  let openCritical = 0;
  let openHigh = 0;
  let openMedium = 0;
  let openLow = 0;
  let slaBreaches = 0;
  let sumMttr = 0;
  let activeExceptions = 0;
  let expiringExceptions = 0;
  let readyCount = 0;
  let pendingCount = 0;
  let remediationCount = 0;
  let siemCount = 0;
  let ciCdCount = 0;
  let dcppCount = 0;
  let caatDoneCount = 0;

  for (const c of capabilities) {
    sumMat += c.overallMaturity;
    sumTarget += c.targetMaturity;
    sumPrior += c.priorMaturity;
    totalControls += c.totalControls;
    compliantControls += c.compliantControls;
    overdueControls += c.overdueControls;
    actionNeededControls += c.actionNeededControls;
    inReviewControls += c.inReviewControls;
    staleEvidenceCount += c.staleEvidenceCount;
    openCritical += c.openCritical;
    openHigh += c.openHigh;
    openMedium += c.openMedium;
    openLow += c.openLow;
    slaBreaches += c.slaBreaches;
    sumMttr += c.mttrDays;
    activeExceptions += c.activeExceptions;
    expiringExceptions += c.expiringExceptions;
    if (c.soaReadiness === 'Ready for SRO Sign-Off') readyCount += 1;
    else if (c.soaReadiness === 'Pending Assurance Review') pendingCount += 1;
    else remediationCount += 1;
    if (c.siemConnected) siemCount += 1;
    if (c.ciCdIntegrated) ciCdCount += 1;
    if (c.dcppVerified) dcppCount += 1;
    if (c.migrationState === 'CAAT Native' || c.migrationState === 'Migrated from RMADS') {
      caatDoneCount += 1;
    }
  }

  const meanMaturity = roundTo(sumMat / n, 2);
  const meanTarget = roundTo(sumTarget / n, 2);
  const meanPrior = roundTo(sumPrior / n, 2);

  return {
    capabilityCount: n,
    meanMaturity,
    meanTarget,
    meanPrior,
    quarterDelta: roundTo(meanMaturity - meanPrior, 2),
    gapToTarget: roundTo(Math.max(0, meanTarget - meanMaturity), 2),
    totalControls,
    compliantControls,
    overdueControls,
    actionNeededControls,
    inReviewControls,
    staleEvidenceCount,
    compliancePercent: totalControls > 0 ? Math.round((compliantControls / totalControls) * 100) : 0,
    openCritical,
    openHigh,
    openCriticalHigh: openCritical + openHigh,
    openMedium,
    openLow,
    slaBreaches,
    avgMttrDays: roundTo(sumMttr / n, 1),
    activeExceptions,
    expiringExceptions,
    readyCount,
    pendingCount,
    remediationCount,
    siemConnectedPct: Math.round((siemCount / n) * 100),
    ciCdIntegratedPct: Math.round((ciCdCount / n) * 100),
    dcppVerifiedPct: Math.round((dcppCount / n) * 100),
    caatTransitionedPct: Math.round((caatDoneCount / n) * 100),
  };
}

export function aggregatePortfolioPrinciples(
  capabilities: SyntheticCapabilityRecord[]
): PortfolioPrinciplePoint[] {
  const n = capabilities.length;
  return PRINCIPLE_TEMPLATES.map((tpl, idx) => {
    const key = PRINCIPLE_KEYS[idx];
    if (n === 0) {
      return {
        id: key,
        number: tpl.number,
        principle: `P${tpl.number} ${tpl.shortLabel}`,
        short: tpl.shortLabel,
        title: tpl.title,
        current: 0,
        prior: 0,
        target: tpl.targetLevel,
        delta: 0,
        gapToTarget: tpl.targetLevel,
      };
    }
    let sumCur = 0;
    let sumPrior = 0;
    let sumTarget = 0;
    for (const c of capabilities) {
      sumCur += c.principleScores[key];
      sumPrior += c.priorPrincipleScores[key];
      sumTarget += key === 'p5' ? Math.max(3, c.targetMaturity - 0.5) : c.targetMaturity;
    }
    const current = roundTo(sumCur / n, 2);
    const prior = roundTo(sumPrior / n, 2);
    const target = roundTo(sumTarget / n, 2);
    return {
      id: key,
      number: tpl.number,
      principle: `P${tpl.number} ${tpl.shortLabel}`,
      short: tpl.shortLabel,
      title: tpl.title,
      current,
      prior,
      target,
      delta: roundTo(current - prior, 2),
      gapToTarget: roundTo(Math.max(0, target - current), 2),
    };
  });
}

export function aggregatePortfolioVulnerabilitySeries(
  capabilities: SyntheticCapabilityRecord[],
  range: TimeRange
) {
  const n = capabilities.length;
  if (n === 0) {
    return filterVulnerabilitySeries([], range);
  }
  let curCrit = 0;
  let curHigh = 0;
  let curMed = 0;
  let curLow = 0;
  let sumNew = 0;
  let sumRem = 0;
  let sumMttr = 0;

  for (const c of capabilities) {
    curCrit += c.openCritical;
    curHigh += c.openHigh;
    curMed += c.openMedium;
    curLow += c.openLow;
    sumNew += c.newLast30d;
    sumRem += c.remediatedLast30d;
    sumMttr += c.mttrDays;
  }

  const avgMttr = sumMttr / n;

  const fullSeries: VulnerabilityPoint[] = MONTHS.map((period, idx) => {
    const wave = 1 + Math.sin((idx + 1) * 0.9) * 0.05;
    const isLatest = idx === MONTHS.length - 1;
    const critical = isLatest ? curCrit : Math.round(curCrit * CRIT_CURVE[idx] * wave);
    const high = isLatest ? curHigh : Math.round(curHigh * HIGH_CURVE[idx]);
    const medium = isLatest ? curMed : Math.round(curMed * MED_CURVE[idx]);
    const low = isLatest ? curLow : Math.round(curLow * LOW_CURVE[idx]);
    const newFindings = isLatest
      ? sumNew
      : Math.round(sumNew * (0.78 + idx * 0.02) * wave);
    const remediated = isLatest
      ? sumRem
      : Math.round(sumRem * (0.72 + idx * 0.025) * (2 - wave));
    const mttrDays = roundTo(isLatest ? avgMttr : avgMttr * MTTR_CURVE[idx], 1);

    return {
      period,
      critical,
      high,
      medium,
      low,
      newFindings,
      remediated,
      mttrDays,
    };
  });

  return filterVulnerabilitySeries(fullSeries, range);
}

export function aggregateTlbBreakdown(
  capabilities: SyntheticCapabilityRecord[]
): TlbBreakdownRow[] {
  return CAPABILITY_TLBS.map((tlb) => {
    const subset = capabilities.filter((c) => c.tlb === tlb);
    const count = subset.length;
    if (count === 0) {
      return {
        tlb,
        imageKey: TLB_THUMBNAIL_KEY[tlb],
        count: 0,
        meanMaturity: 0,
        compliancePercent: 0,
        openCriticalHigh: 0,
        readyCount: 0,
        caatNativeOrMigratedPct: 0,
      };
    }
    const sumMat = subset.reduce((acc, c) => acc + c.overallMaturity, 0);
    const totalCtrls = subset.reduce((acc, c) => acc + c.totalControls, 0);
    const compCtrls = subset.reduce((acc, c) => acc + c.compliantControls, 0);
    const openCH = subset.reduce((acc, c) => acc + c.openCritical + c.openHigh, 0);
    const readyCount = subset.filter((c) => c.soaReadiness === 'Ready for SRO Sign-Off').length;
    const caatDone = subset.filter(
      (c) => c.migrationState === 'CAAT Native' || c.migrationState === 'Migrated from RMADS'
    ).length;

    return {
      tlb,
      imageKey: TLB_THUMBNAIL_KEY[tlb],
      count,
      meanMaturity: roundTo(sumMat / count, 2),
      compliancePercent: totalCtrls > 0 ? Math.round((compCtrls / totalCtrls) * 100) : 0,
      openCriticalHigh: openCH,
      readyCount,
      caatNativeOrMigratedPct: Math.round((caatDone / count) * 100),
    };
  });
}

export function aggregateMigrationBreakdown(
  capabilities: SyntheticCapabilityRecord[]
): MigrationBreakdownRow[] {
  const total = capabilities.length;
  const raw = MIGRATION_STATES.map((state) => {
    const subset = capabilities.filter((c) => c.migrationState === state);
    const count = subset.length;
    const meanMaturity =
      count > 0 ? roundTo(subset.reduce((acc, c) => acc + c.overallMaturity, 0) / count, 2) : 0;
    const exactPct = total > 0 ? (count / total) * 100 : 0;
    const floorPct = Math.floor(exactPct);
    return { state, count, meanMaturity, floorPct, remainder: exactPct - floorPct };
  });

  if (total > 0) {
    let deficit = 100 - raw.reduce((a, r) => a + r.floorPct, 0);
    const order = raw
      .map((r, idx) => ({ idx, rem: r.remainder }))
      .sort((a, b) => b.rem - a.rem);
    for (let i = 0; i < order.length && deficit > 0; i += 1) {
      raw[order[i].idx].floorPct += 1;
      deficit -= 1;
    }
  }

  return raw.map((r) => ({
    state: r.state,
    count: r.count,
    percent: r.floorPct,
    meanMaturity: r.meanMaturity,
  }));
}

/**
 * Aggregates capabilities by any categorical attribute (domain, hostingModel, lifecycleStage, criticality)
 * with largest-remainder percentage rounding summing to exactly 100%.
 */
export function aggregateAttributeBreakdown(
  capabilities: SyntheticCapabilityRecord[],
  labels: readonly string[],
  getLabel: (c: SyntheticCapabilityRecord) => string
): AttributeBreakdownRow[] {
  const total = capabilities.length;
  const raw = labels
    .map((label) => {
      const subset = capabilities.filter((c) => getLabel(c) === label);
      const count = subset.length;
      const sumMat = subset.reduce((a, c) => a + c.overallMaturity, 0);
      const totalCtrls = subset.reduce((a, c) => a + c.totalControls, 0);
      const compCtrls = subset.reduce((a, c) => a + c.compliantControls, 0);
      const openCH = subset.reduce((a, c) => a + c.openCritical + c.openHigh, 0);
      const exactPct = total > 0 ? (count / total) * 100 : 0;
      const floorPct = Math.floor(exactPct);
      return {
        label,
        count,
        floorPct,
        remainder: exactPct - floorPct,
        meanMaturity: count > 0 ? roundTo(sumMat / count, 2) : 0,
        compliancePercent: totalCtrls > 0 ? Math.round((compCtrls / totalCtrls) * 100) : 0,
        openCriticalHigh: openCH,
      };
    })
    .filter((r) => r.count > 0);

  if (total > 0 && raw.length > 0) {
    let deficit = 100 - raw.reduce((a, r) => a + r.floorPct, 0);
    const order = raw
      .map((r, idx) => ({ idx, rem: r.remainder }))
      .sort((a, b) => b.rem - a.rem);
    for (let i = 0; i < order.length && deficit > 0; i += 1) {
      raw[order[i].idx].floorPct += 1;
      deficit -= 1;
    }
  }

  return raw
    .sort((a, b) => b.count - a.count)
    .map((r) => ({
      label: r.label,
      count: r.count,
      percent: r.floorPct,
      meanMaturity: r.meanMaturity,
      compliancePercent: r.compliancePercent,
      openCriticalHigh: r.openCriticalHigh,
    }));
}

/**
 * Ranks Senior Responsible Owners (SROs) within a TLB slice by capability portfolio count.
 */
export function aggregateSroBreakdown(
  capabilities: SyntheticCapabilityRecord[],
  limit: number = 6
): SroBreakdownRow[] {
  const bySro = new Map<string, SyntheticCapabilityRecord[]>();
  for (const c of capabilities) {
    const arr = bySro.get(c.sroName) ?? [];
    arr.push(c);
    bySro.set(c.sroName, arr);
  }
  return Array.from(bySro.entries())
    .map(([sroName, list]) => ({
      sroName,
      capabilityCount: list.length,
      meanMaturity: roundTo(
        list.reduce((a, c) => a + c.overallMaturity, 0) / list.length,
        2
      ),
      openCriticalHigh: list.reduce((a, c) => a + c.openCritical + c.openHigh, 0),
      remediationCount: list.filter((c) => c.soaReadiness === 'Remediation Required').length,
    }))
    .sort((a, b) => b.capabilityCount - a.capabilityCount || a.meanMaturity - b.meanMaturity)
    .slice(0, limit);
}

/**
 * Returns the highest-priority attention capabilities inside a TLB (ordered by SLA breaches,
 * overdue controls, open critical findings, then lowest maturity score).
 */
export function getPriorityAttentionCapabilities(
  capabilities: SyntheticCapabilityRecord[],
  limit: number = 5
): SyntheticCapabilityRecord[] {
  return [...capabilities]
    .sort((a, b) => {
      if (b.slaBreaches !== a.slaBreaches) return b.slaBreaches - a.slaBreaches;
      if (b.overdueControls !== a.overdueControls) return b.overdueControls - a.overdueControls;
      if (b.openCritical !== a.openCritical) return b.openCritical - a.openCritical;
      return a.overallMaturity - b.overallMaturity;
    })
    .slice(0, limit);
}

/**
 * Exports filtered capabilities to formula-injection-safe (CWE-1236) CSV.
 */
export function exportSyntheticCapabilitiesCsv(
  capabilities: SyntheticCapabilityRecord[]
): string {
  const headers = [
    'code',
    'name',
    'tlb',
    'domain',
    'classification',
    'lifecycleStage',
    'hostingModel',
    'migrationState',
    'legacyRmadsId',
    'criticality',
    'supplierTier',
    'sroName',
    'systemOwnerName',
    'assuranceLead',
    'overallMaturity',
    'targetMaturity',
    'priorMaturity',
    'compliancePercent',
    'overdueControls',
    'openCritical',
    'openHigh',
    'openMedium',
    'openLow',
    'slaBreaches',
    'mttrDays',
    'activeExceptions',
    'soaReadiness',
    'lastSoaQuarter',
    'lastAssessedDate',
    'siemConnected',
    'ciCdIntegrated',
    'dcppVerified',
  ];

  const rows = capabilities.map((c) =>
    [
      c.code,
      c.name,
      c.tlb,
      c.domain,
      c.classification,
      c.lifecycleStage,
      c.hostingModel,
      c.migrationState,
      c.legacyRmadsId,
      c.criticality,
      c.supplierTier,
      c.sroName,
      c.systemOwnerName,
      c.assuranceLead,
      c.overallMaturity.toFixed(2),
      c.targetMaturity.toFixed(2),
      c.priorMaturity.toFixed(2),
      c.compliancePercent,
      c.overdueControls,
      c.openCritical,
      c.openHigh,
      c.openMedium,
      c.openLow,
      c.slaBreaches,
      c.mttrDays.toFixed(1),
      c.activeExceptions,
      c.soaReadiness,
      c.lastSoaQuarter,
      c.lastAssessedDate,
      c.siemConnected ? 'Yes' : 'No',
      c.ciCdIntegrated ? 'Yes' : 'No',
      c.dcppVerified ? 'Yes' : 'No',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\n');
}

const CONTROL_TITLES: Record<keyof PrincipleScoreMap, [string, string]> = {
  p1: [
    'Capability boundary & data flow inventory maintained per release',
    'Information asset classification & mission criticality tagged',
  ],
  p2: [
    'Living threat model updated for architectural epics',
    'Dedicated sprint capacity allocated for security debt',
  ],
  p3: [
    'Quarterly CAAT self-assessment completed with evidence links',
    'Time-bound risk exceptions have SRO expiry triggers',
  ],
  p4: [
    'Phishing-resistant MFA & least-privilege RBAC enforced',
    'Encryption at rest & in transit validated against NCSC guidance',
  ],
  p5: [
    'DEFSTAN 05-138 / DCPP supplier risk profiles verified',
    'CycloneDX SBOM generated on every production build',
  ],
  p6: [
    'Annual CHECK ITHC high-severity findings remediated within SLA',
    'Automated SAST, DAST & dependency gates blocking releases',
  ],
  p7: [
    'Protective monitoring telemetry streaming to MOD SOC SIEM',
    'Cyber incident playbook exercised within past 6 months',
  ],
};

const VULN_TITLES = [
  'Outdated native parser dependency flagged in runtime container image',
  'Missing object-level authorisation check on secondary API route',
  'Permissive TLS 1.2 cipher suite on legacy interconnect relay',
  'Unrotated customer-managed KMS key tag in staging enclave',
  'Excessive read-write IAM role privilege on batch worker service',
  'Permissive Content-Security-Policy fallback on reporting module',
  'Missing rate-limit guard on token introspection endpoint',
  'Transitive advisory in PDF/CSV document export helper',
] as const;

const SOURCES: VulnerabilitySource[] = ['ITHC', 'SAST', 'DAST', 'SBOM', 'CSPM'];

/**
 * Lazily materializes a complete interactive CapabilityWorkspace (14 controls,
 * vulnerability trends, findings, exceptions, locked SoA snapshot, RMADS mappings,
 * and audit logs) deterministically for ANY of the 1,000 synthetic capabilities.
 */
export function materializeCapabilityWorkspace(
  cap: SyntheticCapabilityRecord
): CapabilityWorkspace {
  const existingFlagship = INITIAL_WORKSPACES.find((w) => w.meta.id === cap.id);
  if (existingFlagship) return existingFlagship;

  const seedNum = Number(cap.code.replace(/\D/g, '')) || 1001;
  const rng = createMulberry32(seedNum * 7919 + 42);

  // Distribute statuses deterministically to match capability control counts
  const statusPool: ControlStatus[] = [
    ...Array<ControlStatus>(cap.overdueControls).fill('Overdue'),
    ...Array<ControlStatus>(cap.actionNeededControls).fill('Action Needed'),
    ...Array<ControlStatus>(cap.inReviewControls).fill('In Review'),
    ...Array<ControlStatus>(cap.compliantControls).fill('Compliant'),
  ];
  while (statusPool.length < 14) statusPool.push('Compliant');

  const principles = PRINCIPLE_TEMPLATES.map((tpl, pIdx) => {
    const key = PRINCIPLE_KEYS[pIdx];
    const score = cap.principleScores[key];
    const lvlA = clamp(Math.round(score + (rng() > 0.5 ? 0.35 : -0.35)), 1, 5);
    const lvlB = clamp(Math.round(score * 2 - lvlA), 1, 5);
    const targetLvl = key === 'p5' ? 3 : Math.round(cap.targetMaturity);
    const titles = CONTROL_TITLES[key];

    const controls: AssuranceControl[] = [0, 1].map((slot) => {
      const idx = pIdx * 2 + slot;
      const st = statusPool[idx] ?? 'Compliant';
      const age =
        st === 'Overdue'
          ? 74 + Math.floor(rng() * 52)
          : st === 'Action Needed'
            ? 32 + Math.floor(rng() * 38)
            : st === 'In Review'
              ? 18 + Math.floor(rng() * 28)
              : 2 + Math.floor(rng() * 24);
      return {
        id: `${cap.id}-c${pIdx + 1}-${slot + 1}`,
        code: `SBD-${pIdx + 1}.${slot + 1}`,
        principleId: tpl.id,
        title: titles[slot],
        currentLevel: slot === 0 ? lvlA : lvlB,
        targetLevel: targetLvl,
        status: st,
        owner:
          slot === 0
            ? `${cap.systemOwnerName} (System Owner)`
            : `${cap.assuranceLead} (Assurance)`,
        evidenceAgeDays: age,
        sourceArtifact: `${cap.code} ${tpl.shortLabel} Evidence Packet #${120 + idx}`,
        rationale: `Assessed for ${cap.name} (${cap.hostingModel}) under MOD Secure by Design ${tpl.title}.`,
        legacyRmadsRef:
          cap.migrationState === 'CAAT Native' ? '' : `RMADS §${pIdx + 1}.${slot + 1}`,
        lastUpdated: formatOffsetDate(age),
        migratedFromRmads: cap.migrationState === 'Migrated from RMADS' && slot === 0,
        supplierScoped: pIdx === 4 || (pIdx === 5 && slot === 0) || (pIdx === 3 && slot === 1),
      };
    });

    return {
      ...tpl,
      targetLevel: targetLvl,
      priorQuarterLevel: cap.priorPrincipleScores[key],
      controls,
    };
  });

  const vulnSeries = aggregatePortfolioVulnerabilitySeries([cap], '1Y').points;

  const findings: VulnerabilityFinding[] = [];
  const emitFinding = (severity: VulnerabilitySeverity, count: number) => {
    for (let i = 0; i < count; i += 1) {
      const idx = findings.length + 1;
      const src = pickOne(rng, SOURCES);
      const isBreach =
        (severity === 'Critical' || severity === 'High') &&
        findings.filter((f) => f.slaDueAt < TODAY_ISO).length < cap.slaBreaches;
      const slaDueAt = isBreach
        ? formatOffsetDate(2 + Math.floor(rng() * 9))
        : new Date(Date.parse(TODAY_ISO) + (7 + Math.floor(rng() * 25)) * 86_400_000)
            .toISOString()
            .slice(0, 10);
      findings.push({
        id: `${cap.id}-vf-${idx}`,
        refCode: `${src}-${cap.code.slice(4)}-${String(idx).padStart(2, '0')}`,
        title: pickOne(rng, VULN_TITLES),
        source: src,
        severity,
        cve:
          src === 'SBOM'
            ? `CVE-2026-${10000 + ((seedNum * 37 + idx * 19) % 89000)}`
            : `CWE-${200 + ((seedNum + idx * 17) % 600)}`,
        status: i % 2 === 0 ? 'Open' : 'In Progress',
        assignee: `${cap.systemOwnerName} (Delivery)`,
        detectedAt: formatOffsetDate(5 + Math.floor(rng() * 35)),
        slaDueAt,
      });
    }
  };

  emitFinding('Critical', Math.min(cap.openCritical, 4));
  emitFinding('High', Math.min(cap.openHigh, 6));
  emitFinding('Medium', Math.min(cap.openMedium, 4));
  emitFinding('Low', Math.min(cap.openLow, 2));

  const exceptions: RiskException[] = Array.from({ length: cap.activeExceptions }, (_, idx) => {
    const expiring = idx < cap.expiringExceptions;
    const expiryMs =
      Date.parse(TODAY_ISO) + (expiring ? 6 + idx * 3 : 35 + idx * 25) * 86_400_000;
    return {
      id: `${cap.id}-ex-${idx + 1}`,
      code: `EX-${cap.code.slice(4)}-${String(idx + 1).padStart(2, '0')}`,
      controlCode: `SBD-${3 + (idx % 4)}.1`,
      title: `Time-bound ${cap.hostingModel} transition deviation #${idx + 1}`,
      rationale: `Pending scheduled release window for ${cap.name} (${cap.lifecycleStage}).`,
      compensatingControls: 'Restricted MoDNet segmentation, mTLS, and active MOD SOC SIEM alerting.',
      requestedBy: `${cap.systemOwnerName} (System Owner)`,
      status: idx === 0 ? 'Approved' : 'Pending',
      approvedBySro: idx === 0 ? `${cap.sroName} (SRO)` : '',
      expiresAt: new Date(expiryMs).toISOString().slice(0, 10),
      createdAt: formatOffsetDate(28 + idx * 12),
    };
  });

  const digestSeed = `${seedNum.toString(16).padStart(8, '0')}${((seedNum * 2654435761) >>> 0)
    .toString(16)
    .padStart(8, '0')}`;

  const statements = [
    {
      id: `${cap.id}-soa-prev`,
      quarter: cap.lastSoaQuarter,
      overallScore: cap.priorMaturity,
      targetScore: cap.targetMaturity,
      compliancePercent: Math.max(20, cap.compliancePercent - 4),
      overdueCount: cap.overdueControls,
      signerName: cap.sroName,
      signerTitle: 'Senior Responsible Owner (SRO)',
      endorsedAt: cap.lastSoaDate,
      residualRiskNotes: `Living Statement of Assurance endorsed for ${cap.name} (${cap.tlb} · ${cap.domain}).`,
      reviewCycleDays: 90,
      hashDigest: digestSeed.repeat(4),
      locked: true,
    },
  ];

  const auditLogs: AuditLogEntry[] = [
    {
      id: `${cap.id}-al-1`,
      timestamp: `${cap.lastAssessedDate}T11:20:00Z`,
      actorName: `${cap.assuranceLead} (Assurance)`,
      actorRole: 'assurance',
      action: 'REFRESH_EVIDENCE',
      outcome: 'Allowed',
      entityType: 'ControlAssessment',
      entityRef: 'SBD-4.1',
      summary: `Completed continuous maturity check for ${cap.code} (${cap.name}).`,
      beforeState: `Score ${cap.priorMaturity.toFixed(2)}`,
      afterState: `Score ${cap.overallMaturity.toFixed(2)}`,
    },
    {
      id: `${cap.id}-al-2`,
      timestamp: `${cap.lastSoaDate}T14:45:00Z`,
      actorName: `${cap.sroName} (SRO)`,
      actorRole: 'sro',
      action: 'ENDORSE_SOA',
      outcome: 'Allowed',
      entityType: 'StatementOfAssurance',
      entityRef: cap.lastSoaQuarter,
      summary: `Locked living Statement of Assurance snapshot for ${cap.lastSoaQuarter}.`,
      beforeState: 'Draft',
      afterState: `Locked (${digestSeed.slice(0, 8)}...)`,
    },
  ];

  return {
    meta: {
      id: cap.id,
      name: cap.name,
      tlb: `${cap.tlb} · ${cap.domain}`,
      classification: cap.classification,
      lifecycleStage: cap.lifecycleStage,
      targetMaturity: cap.targetMaturity,
      legacyRmadsId: cap.legacyRmadsId,
      sroName: cap.sroName,
      systemOwnerName: cap.systemOwnerName,
      description: cap.description,
    },
    principles,
    vulnerabilitySeries: vulnSeries,
    findings,
    exceptions,
    statements,
    rmadsMappings: INITIAL_RMADS_MAPPINGS.slice(0, cap.migrationState === 'CAAT Native' ? 4 : 8),
    auditLogs,
    aiAdvisories: [],
  };
}
