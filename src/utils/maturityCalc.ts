import {
  AssuranceControl,
  MaturityPrinciple,
  RiskException,
  StakeholderRole,
  TimeRange,
  VulnerabilityFinding,
  VulnerabilityPoint,
} from '../types/caat';

export interface OverallMaturitySummary {
  overallScore: number;
  targetScore: number;
  gap: number;
  priorQuarterScore: number;
  quarterDelta: number;
  totalControls: number;
  compliantControls: number;
  compliancePercent: number;
  overdueControls: number;
  actionNeededControls: number;
  inReviewControls: number;
  staleEvidenceCount: number;
  readinessState: 'Ready for SRO Sign-Off' | 'Pending Assurance Review' | 'Remediation Required';
}

export interface DriftAlertSummary {
  overdueControls: number;
  staleEvidence: number;
  slaBreachedFindings: number;
  expiringExceptions: number;
  totalAlerts: number;
}

export interface QuarterlyDiffRow {
  principleId: string;
  number: number;
  shortLabel: string;
  title: string;
  priorLevel: number;
  currentLevel: number;
  targetLevel: number;
  delta: number;
  gapToTarget: number;
}

export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function computePrincipleMaturity(controls: AssuranceControl[]): number {
  if (controls.length === 0) return 0;
  const total = controls.reduce((acc, c) => acc + c.currentLevel, 0);
  return roundTo(total / controls.length, 2);
}

export function computeOverallMaturity(principles: MaturityPrinciple[]): OverallMaturitySummary {
  const allControls = principles.flatMap((p) => p.controls);
  const totalControls = allControls.length;

  if (principles.length === 0 || totalControls === 0) {
    return {
      overallScore: 0,
      targetScore: 0,
      gap: 0,
      priorQuarterScore: 0,
      quarterDelta: 0,
      totalControls: 0,
      compliantControls: 0,
      compliancePercent: 0,
      overdueControls: 0,
      actionNeededControls: 0,
      inReviewControls: 0,
      staleEvidenceCount: 0,
      readinessState: 'Remediation Required',
    };
  }

  const activePrinciples = principles.filter((p) => p.controls.length > 0);
  const denom = activePrinciples.length || 1;
  const principleScores = activePrinciples.map((p) => computePrincipleMaturity(p.controls));
  const overallScore = roundTo(
    principleScores.reduce((acc, s) => acc + s, 0) / denom,
    2
  );
  const targetScore = roundTo(
    activePrinciples.reduce((acc, p) => acc + p.targetLevel, 0) / denom,
    2
  );
  const priorQuarterScore = roundTo(
    activePrinciples.reduce((acc, p) => acc + p.priorQuarterLevel, 0) / denom,
    2
  );

  const compliantControls = allControls.filter((c) => c.status === 'Compliant').length;
  const overdueControls = allControls.filter((c) => c.status === 'Overdue').length;
  const actionNeededControls = allControls.filter((c) => c.status === 'Action Needed').length;
  const inReviewControls = allControls.filter((c) => c.status === 'In Review').length;
  const staleEvidenceCount = allControls.filter((c) => c.evidenceAgeDays > 60).length;

  const compliancePercent = Math.round((compliantControls / totalControls) * 100);
  const gap = roundTo(Math.max(0, targetScore - overallScore), 2);
  const quarterDelta = roundTo(overallScore - priorQuarterScore, 2);

  let readinessState: OverallMaturitySummary['readinessState'] = 'Ready for SRO Sign-Off';
  if (overdueControls > 0 || actionNeededControls >= 2) {
    readinessState = 'Remediation Required';
  } else if (inReviewControls > 0 || actionNeededControls > 0) {
    readinessState = 'Pending Assurance Review';
  }

  return {
    overallScore,
    targetScore,
    gap,
    priorQuarterScore,
    quarterDelta,
    totalControls,
    compliantControls,
    compliancePercent,
    overdueControls,
    actionNeededControls,
    inReviewControls,
    staleEvidenceCount,
    readinessState,
  };
}

export function computeQuarterlyDiff(principles: MaturityPrinciple[]): QuarterlyDiffRow[] {
  return principles.map((p) => {
    const current = computePrincipleMaturity(p.controls);
    return {
      principleId: p.id,
      number: p.number,
      shortLabel: p.shortLabel,
      title: p.title,
      priorLevel: p.priorQuarterLevel,
      currentLevel: current,
      targetLevel: p.targetLevel,
      delta: roundTo(current - p.priorQuarterLevel, 2),
      gapToTarget: roundTo(Math.max(0, p.targetLevel - current), 2),
    };
  });
}

export function daysBetweenIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(fromIso.slice(0, 10));
  const toMs = Date.parse(toIso.slice(0, 10));
  if (Number.isNaN(fromMs) || Number.isNaN(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
}

export function computeDriftAlerts(
  principles: MaturityPrinciple[],
  findings: VulnerabilityFinding[],
  exceptions: RiskException[],
  todayIso: string
): DriftAlertSummary {
  const allControls = principles.flatMap((p) => p.controls);
  const overdueControls = allControls.filter((c) => c.status === 'Overdue').length;
  const staleEvidence = allControls.filter((c) => c.evidenceAgeDays > 60).length;

  const slaBreachedFindings = findings.filter((f) => {
    if (f.status === 'Remediated' || f.status === 'Accepted') return false;
    if (f.severity !== 'Critical' && f.severity !== 'High') return false;
    return daysBetweenIso(todayIso, f.slaDueAt) < 0;
  }).length;

  const expiringExceptions = exceptions.filter((e) => {
    if (e.status !== 'Approved' && e.status !== 'Pending') return false;
    const daysLeft = daysBetweenIso(todayIso, e.expiresAt);
    return daysLeft <= 14;
  }).length;

  return {
    overdueControls,
    staleEvidence,
    slaBreachedFindings,
    expiringExceptions,
    totalAlerts: overdueControls + staleEvidence + slaBreachedFindings + expiringExceptions,
  };
}

export function filterPrinciplesForRole(
  principles: MaturityPrinciple[],
  role: StakeholderRole
): MaturityPrinciple[] {
  if (role !== 'supplier') return principles;
  return principles.map((p) => ({
    ...p,
    controls: p.controls.filter((c) => c.supplierScoped),
  }));
}

export function filterVulnerabilitySeries(
  series: VulnerabilityPoint[],
  range: TimeRange
): {
  points: VulnerabilityPoint[];
  latestOpenCriticalHigh: number;
  deltaCriticalHigh: number;
  latestMttr: number;
  mttrDelta: number;
} {
  const counts: Record<TimeRange, number> = {
    '30D': 2,
    '90D': 3,
    '6M': 6,
    '1Y': 12,
  };
  const sliceLen = Math.min(series.length, counts[range]);
  const points = series.slice(series.length - sliceLen);

  if (points.length === 0) {
    return {
      points: [],
      latestOpenCriticalHigh: 0,
      deltaCriticalHigh: 0,
      latestMttr: 0,
      mttrDelta: 0,
    };
  }

  const first = points[0];
  const last = points[points.length - 1];
  const firstCH = first.critical + first.high;
  const lastCH = last.critical + last.high;

  return {
    points,
    latestOpenCriticalHigh: lastCH,
    deltaCriticalHigh: lastCH - firstCH,
    latestMttr: last.mttrDays,
    mttrDelta: roundTo(last.mttrDays - first.mttrDays, 1),
  };
}

export type RoleAction =
  | 'edit_control_score'
  | 'edit_control_status'
  | 'edit_control_evidence'
  | 'sign_off_soa'
  | 'view_risk_balance'
  | 'approve_rmads_migration'
  | 'submit_exception'
  | 'approve_exception'
  | 'ingest_vulnerabilities'
  | 'edit_vulnerability_status'
  | 'view_audit_log'
  | 'export_brief';

export function canRolePerform(role: StakeholderRole, action: RoleAction): boolean {
  switch (action) {
    case 'edit_control_score':
      return role === 'assurance' || role === 'system_owner';
    case 'edit_control_status':
      return role === 'assurance' || role === 'system_owner' || role === 'operational';
    case 'edit_control_evidence':
      return (
        role === 'assurance' ||
        role === 'system_owner' ||
        role === 'operational' ||
        role === 'supplier'
      );
    case 'sign_off_soa':
      return role === 'sro';
    case 'view_risk_balance':
      return role === 'sro' || role === 'assurance' || role === 'system_owner';
    case 'approve_rmads_migration':
      return role === 'assurance' || role === 'system_owner';
    case 'submit_exception':
      return role === 'system_owner' || role === 'assurance' || role === 'operational';
    case 'approve_exception':
      return role === 'sro';
    case 'ingest_vulnerabilities':
      return role === 'operational' || role === 'assurance' || role === 'supplier';
    case 'edit_vulnerability_status':
      return role === 'operational' || role === 'assurance';
    case 'view_audit_log':
      return role === 'sro' || role === 'assurance' || role === 'system_owner';
    case 'export_brief':
      return role !== 'supplier';
    default:
      return false;
  }
}

export function getMaturityLabel(level: number): string {
  if (level >= 4.5) return 'Level 5 · Optimised';
  if (level >= 3.5) return 'Level 4 · Quantitatively Managed';
  if (level >= 2.5) return 'Level 3 · Defined';
  if (level >= 1.5) return 'Level 2 · Repeatable';
  return 'Level 1 · Initial';
}
