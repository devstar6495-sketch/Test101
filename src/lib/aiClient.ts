import { StakeholderRole } from '../types/caat';

export class AiApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'AiApiError';
    this.status = status;
    this.code = code;
  }
}

export interface AiEnvelope<T> {
  data: T;
  modelId: string;
  region: string;
  provider: 'vertex-ai' | 'gemini-api-fallback';
}

async function postAiJson<T>(
  path: string,
  activeRole: StakeholderRole,
  payload: Record<string, unknown>
): Promise<AiEnvelope<T>> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-caat-role': activeRole,
      },
      body: JSON.stringify({ ...payload, activeRole }),
    });
  } catch {
    throw new AiApiError(
      'Local assurance API is unreachable.',
      503,
      'NETWORK_UNAVAILABLE'
    );
  }

  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    // Ignore non-JSON error body
  }

  if (!res.ok) {
    throw new AiApiError(
      String(json.error || `AI request failed (${res.status}).`),
      res.status,
      String(json.code || 'AI_ERROR')
    );
  }

  return json as unknown as AiEnvelope<T>;
}

export interface AiRmadsClauseResponse {
  executiveNote: string;
  rows: Array<{
    id?: string;
    rmadsRef: string;
    rmadsSection: string;
    legacySummary: string;
    legacyRating: string;
    caatPrincipleId: string;
    caatEntity: string;
    suggestedLevel: number;
    confidence: number;
    notes: string;
  }>;
}

export function fetchAiRmadsCrosswalk(
  activeRole: StakeholderRole,
  payload: {
    capabilityName: string;
    mode: 'ingest' | 'reanalyze';
    importFormat?: 'csv' | 'json' | 'narrative';
    rawContent?: string;
    existingRows?: Array<{
      id: string;
      rmadsRef: string;
      rmadsSection: string;
      legacySummary: string;
      legacyRating: string;
    }>;
  }
): Promise<AiEnvelope<AiRmadsClauseResponse>> {
  return postAiJson<AiRmadsClauseResponse>('/api/ai/rmads-crosswalk', activeRole, payload);
}

export interface AiSoaDraftResponse {
  residualRiskStatement: string;
  keyConditions: string[];
  recommendedReviewDays: 30 | 60 | 90;
}

export function fetchAiSoaDraft(
  activeRole: StakeholderRole,
  payload: {
    capabilityName: string;
    tlb: string;
    classification: string;
    quarter: string;
    overallScore: number;
    targetScore: number;
    compliancePercent: number;
    overdueControls: Array<{
      code: string;
      title: string;
      status: string;
      currentLevel: number;
      targetLevel: number;
    }>;
    openCriticalHighFindings: Array<{
      refCode: string;
      title: string;
      severity: string;
      slaDueAt: string;
    }>;
    activeExceptions: Array<{
      code: string;
      controlCode: string;
      title: string;
      status: string;
      expiresAt: string;
    }>;
  }
): Promise<AiEnvelope<AiSoaDraftResponse>> {
  return postAiJson<AiSoaDraftResponse>('/api/ai/soa-draft', activeRole, payload);
}

export interface AiExceptionDraftResponse {
  suggestedTitle: string;
  rationale: string;
  compensatingControls: string;
  suggestedDurationDays: number;
}

export function fetchAiExceptionDraft(
  activeRole: StakeholderRole,
  payload: {
    capabilityName: string;
    classification: string;
    controlCode: string;
    controlTitle?: string;
    controlRationale?: string;
    deliveryConstraintHint?: string;
  }
): Promise<AiEnvelope<AiExceptionDraftResponse>> {
  return postAiJson<AiExceptionDraftResponse>('/api/ai/exception-draft', activeRole, payload);
}

export interface AiSroBriefResponse {
  recommendation: 'Approve with Conditions' | 'Request Stronger Controls' | 'Reject';
  residualExposureRating: 'Low' | 'Moderate' | 'Elevated' | 'High';
  advisorySummary: string;
  scrutinyPoints: string[];
}

export function fetchAiExceptionSroBrief(
  activeRole: StakeholderRole,
  payload: {
    capabilityName: string;
    classification: string;
    exception: {
      code: string;
      controlCode: string;
      title: string;
      rationale: string;
      compensatingControls: string;
      expiresAt: string;
    };
  }
): Promise<AiEnvelope<AiSroBriefResponse>> {
  return postAiJson<AiSroBriefResponse>('/api/ai/exception-sro-brief', activeRole, payload);
}

export interface AiSprintPlanResponse {
  executiveSummary: string;
  systemicThemes: string[];
  prioritizedActions: Array<{
    refCode: string;
    priorityRank: number;
    mappedControlCode: string;
    rationale: string;
    immediateAction: string;
  }>;
}

export interface AiFindingPlaybookResponse {
  refCode: string;
  mappedControlCode: string;
  rootCauseSummary: string;
  remediationSteps: string[];
  verificationArtifact: string;
  waiverGuidance: string;
}

export function fetchAiVulnerabilitySprintPlan(
  activeRole: StakeholderRole,
  payload: {
    capabilityName: string;
    todayIso: string;
    findings: Array<{
      refCode: string;
      title: string;
      source: string;
      severity: string;
      cve: string;
      status: string;
      slaDueAt: string;
    }>;
  }
): Promise<AiEnvelope<AiSprintPlanResponse>> {
  return postAiJson<AiSprintPlanResponse>('/api/ai/vulnerability-triage', activeRole, {
    ...payload,
    mode: 'sprint_plan',
  });
}

export function fetchAiVulnerabilityPlaybook(
  activeRole: StakeholderRole,
  payload: {
    capabilityName: string;
    todayIso: string;
    finding: {
      refCode: string;
      title: string;
      source: string;
      severity: string;
      cve: string;
      status: string;
      slaDueAt: string;
    };
  }
): Promise<AiEnvelope<AiFindingPlaybookResponse>> {
  return postAiJson<AiFindingPlaybookResponse>('/api/ai/vulnerability-triage', activeRole, {
    ...payload,
    mode: 'finding_playbook',
  });
}
