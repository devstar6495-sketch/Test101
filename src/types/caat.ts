export type PortalTab =
  | 'start'
  | 'dashboard'
  | 'vulnerabilities'
  | 'exceptions'
  | 'migration'
  | 'governance'
  | 'architecture';

export type ClassificationTier = 'OFFICIAL' | 'OFFICIAL-SENSITIVE';

export type LifecycleStage = 'Discovery' | 'Alpha' | 'Beta' | 'Live' | 'Retiring';

export type StakeholderRole =
  | 'sro'
  | 'system_owner'
  | 'assurance'
  | 'operational'
  | 'supplier';

export type ControlStatus =
  | 'Compliant'
  | 'In Review'
  | 'Action Needed'
  | 'Overdue';

export interface CapabilityMeta {
  id: string;
  name: string;
  tlb: string;
  classification: ClassificationTier;
  lifecycleStage: LifecycleStage;
  targetMaturity: number;
  legacyRmadsId: string;
  sroName: string;
  systemOwnerName: string;
  description: string;
}

export interface AssuranceControl {
  id: string;
  code: string;
  principleId: string;
  title: string;
  currentLevel: number; // 1 to 5
  targetLevel: number; // 1 to 5
  status: ControlStatus;
  owner: string;
  evidenceAgeDays: number;
  sourceArtifact: string;
  rationale: string;
  legacyRmadsRef: string;
  lastUpdated: string;
  migratedFromRmads: boolean;
  supplierScoped: boolean;
}

export interface MaturityPrinciple {
  id: string;
  number: number;
  shortLabel: string;
  title: string;
  description: string;
  targetLevel: number;
  priorQuarterLevel: number;
  controls: AssuranceControl[];
}

export type TimeRange = '30D' | '90D' | '6M' | '1Y';

export interface VulnerabilityPoint {
  period: string;
  critical: number;
  high: number;
  medium: number;
  low: number;
  newFindings: number;
  remediated: number;
  mttrDays: number;
}

export type VulnerabilitySource = 'ITHC' | 'SAST' | 'DAST' | 'SBOM' | 'CSPM';
export type VulnerabilitySeverity = 'Critical' | 'High' | 'Medium' | 'Low';
export type VulnerabilityStatus = 'Open' | 'In Progress' | 'Remediated' | 'Accepted';

export interface VulnerabilityFinding {
  id: string;
  refCode: string;
  title: string;
  source: VulnerabilitySource;
  severity: VulnerabilitySeverity;
  cve: string;
  status: VulnerabilityStatus;
  assignee: string;
  detectedAt: string;
  slaDueAt: string;
}

export type ExceptionStatus = 'Pending' | 'Approved' | 'Rejected' | 'Expired';

export interface RiskException {
  id: string;
  code: string;
  controlCode: string;
  title: string;
  rationale: string;
  compensatingControls: string;
  requestedBy: string;
  status: ExceptionStatus;
  approvedBySro: string;
  expiresAt: string;
  createdAt: string;
}

export interface SoaSnapshot {
  id: string;
  quarter: string;
  overallScore: number;
  targetScore: number;
  compliancePercent: number;
  overdueCount: number;
  signerName: string;
  signerTitle: string;
  endorsedAt: string;
  residualRiskNotes: string;
  reviewCycleDays: number;
  hashDigest: string;
  locked: boolean;
}

export type MappingStatus = 'Approved' | 'Review Needed' | 'Unmapped';

export interface RmadsMappingRow {
  id: string;
  rmadsRef: string;
  rmadsSection: string;
  legacySummary: string;
  legacyRating: string;
  caatPrincipleId: string;
  caatEntity: string;
  suggestedLevel: number;
  confidence: number; // 0 to 100
  status: MappingStatus;
  notes: string;
}

export type PermissionLevel = 'Full' | 'Approve' | 'Edit' | 'Submit' | 'Read' | 'None';

export interface RbacCapabilityRow {
  id: string;
  capability: string;
  category: string;
  description: string;
  permissions: Record<StakeholderRole, PermissionLevel>;
}

export type AuditOutcome = 'Allowed' | 'Denied';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: StakeholderRole;
  action: string;
  outcome: AuditOutcome;
  entityType: string;
  entityRef: string;
  summary: string;
  beforeState: string;
  afterState: string;
}

export type AiAdvisoryType =
  | 'rmads_crosswalk'
  | 'soa_draft'
  | 'exception_draft'
  | 'sro_brief'
  | 'vuln_sprint_plan'
  | 'vuln_playbook';

export interface AiAdvisoryRecord {
  id: string;
  capabilityId: string;
  advisoryType: AiAdvisoryType;
  targetRef: string;
  actorName: string;
  actorRole: StakeholderRole;
  modelId: string;
  region: string;
  summary: string;
  payloadJson: string;
  createdAt: string;
}

export interface CapabilityWorkspace {
  meta: CapabilityMeta;
  principles: MaturityPrinciple[];
  vulnerabilitySeries: VulnerabilityPoint[];
  findings: VulnerabilityFinding[];
  exceptions: RiskException[];
  statements: SoaSnapshot[];
  rmadsMappings: RmadsMappingRow[];
  auditLogs: AuditLogEntry[];
  aiAdvisories: AiAdvisoryRecord[];
}

export type DefenceImageKey =
  | 'cyber'
  | 'aviation'
  | 'air'
  | 'land'
  | 'maritime'
  | 'carrier'
  | 'comms';

export type CapabilityTlb =
  | 'Royal Navy'
  | 'British Army'
  | 'Royal Air Force'
  | 'Strategic Command'
  | 'Defence Digital'
  | 'DE&S';

export type CapabilityDomain =
  | 'Maritime'
  | 'Land'
  | 'Air'
  | 'Space'
  | 'Cyber'
  | 'Corporate';

export type HostingModel =
  | 'MODCloud'
  | 'MoDNet On-Prem'
  | 'Crown Sovereign'
  | 'Deployed Tactical'
  | 'Hybrid SaaS';

export type MigrationState =
  | 'CAAT Native'
  | 'Migrated from RMADS'
  | 'In Migration'
  | 'Legacy RMADS';

export type SupplierTier =
  | 'Internal MOD'
  | 'Tier 1 Partner'
  | 'Tier 2 Partner'
  | 'SME Sovereign';

export type CapabilityCriticality =
  | 'Tier 1 Mission Critical'
  | 'Tier 2 Operational'
  | 'Tier 3 Business';

export type SoaReadinessState =
  | 'Ready for SRO Sign-Off'
  | 'Pending Assurance Review'
  | 'Remediation Required';

export interface PrincipleScoreMap {
  p1: number;
  p2: number;
  p3: number;
  p4: number;
  p5: number;
  p6: number;
  p7: number;
}

export interface SyntheticCapabilityRecord {
  id: string;
  code: string; // CAP-0001 .. CAP-1000
  name: string;
  description: string;
  tlb: CapabilityTlb;
  domain: CapabilityDomain;
  classification: ClassificationTier;
  lifecycleStage: LifecycleStage;
  hostingModel: HostingModel;
  migrationState: MigrationState;
  legacyRmadsId: string;
  supplierTier: SupplierTier;
  supplierScoped: boolean;
  sroName: string;
  systemOwnerName: string;
  assuranceLead: string;
  criticality: CapabilityCriticality;
  principleScores: PrincipleScoreMap;
  priorPrincipleScores: PrincipleScoreMap;
  targetMaturity: number;
  overallMaturity: number;
  priorMaturity: number;
  compliancePercent: number;
  totalControls: number;
  compliantControls: number;
  overdueControls: number;
  actionNeededControls: number;
  inReviewControls: number;
  staleEvidenceCount: number;
  openCritical: number;
  openHigh: number;
  openMedium: number;
  openLow: number;
  slaBreaches: number;
  mttrDays: number;
  remediatedLast30d: number;
  newLast30d: number;
  activeExceptions: number;
  expiringExceptions: number;
  lastSoaQuarter: string;
  lastSoaDate: string;
  soaReadiness: SoaReadinessState;
  lastAssessedDate: string;
  evidenceCoveragePct: number;
  ciCdIntegrated: boolean;
  siemConnected: boolean;
  dcppVerified: boolean;
  imageKey: DefenceImageKey;
  isFlagship: boolean;
}

export interface PortfolioFilters {
  search: string;
  tlb: CapabilityTlb | 'all';
  domain: CapabilityDomain | 'all';
  stage: LifecycleStage | 'all';
  migration: MigrationState | 'all';
  classification: ClassificationTier | 'all';
  readiness: SoaReadinessState | 'all';
  hosting: HostingModel | 'all';
  criticality: CapabilityCriticality | 'all';
  onlySlaBreach: boolean;
  onlyOverdue: boolean;
  onlyStaleEvidence: boolean;
  onlyExpiringWaivers: boolean;
}

export interface AttributeBreakdownRow {
  label: string;
  count: number;
  percent: number;
  meanMaturity: number;
  compliancePercent: number;
  openCriticalHigh: number;
}

export interface SroBreakdownRow {
  sroName: string;
  capabilityCount: number;
  meanMaturity: number;
  openCriticalHigh: number;
  remediationCount: number;
}

export interface PortfolioSummary {
  capabilityCount: number;
  meanMaturity: number;
  meanTarget: number;
  meanPrior: number;
  quarterDelta: number;
  gapToTarget: number;
  totalControls: number;
  compliantControls: number;
  overdueControls: number;
  actionNeededControls: number;
  inReviewControls: number;
  staleEvidenceCount: number;
  compliancePercent: number;
  openCritical: number;
  openHigh: number;
  openCriticalHigh: number;
  openMedium: number;
  openLow: number;
  slaBreaches: number;
  avgMttrDays: number;
  activeExceptions: number;
  expiringExceptions: number;
  readyCount: number;
  pendingCount: number;
  remediationCount: number;
  siemConnectedPct: number;
  ciCdIntegratedPct: number;
  dcppVerifiedPct: number;
  caatTransitionedPct: number;
}

export interface PortfolioPrinciplePoint {
  id: keyof PrincipleScoreMap;
  number: number;
  principle: string;
  short: string;
  title: string;
  current: number;
  prior: number;
  target: number;
  delta: number;
  gapToTarget: number;
}

export interface TlbBreakdownRow {
  tlb: CapabilityTlb;
  imageKey: DefenceImageKey;
  count: number;
  meanMaturity: number;
  compliancePercent: number;
  openCriticalHigh: number;
  readyCount: number;
  caatNativeOrMigratedPct: number;
}

export interface MigrationBreakdownRow {
  state: MigrationState;
  count: number;
  percent: number;
  meanMaturity: number;
}

