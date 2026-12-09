import { GoogleGenAI, Schema, Type } from '@google/genai';
import type { StakeholderRole } from '../src/types/caat.ts';
import { translateBilToGsc } from '../src/utils/rmadsMapper.ts';

export const PINNED_GCP_PROJECT =
  process.env.GOOGLE_CLOUD_PROJECT ||
  process.env.GCLOUD_PROJECT ||
  'naddaichack26lon-649';
export const PINNED_VERTEX_REGION = 'europe-west2';
export const PINNED_GEMINI_MODEL = 'gemini-3.5-flash';

export type AiEndpointId =
  | 'rmads-crosswalk'
  | 'soa-draft'
  | 'exception-draft'
  | 'exception-sro-brief'
  | 'vulnerability-triage';

const VALID_ROLES: Set<string> = new Set([
  'sro',
  'system_owner',
  'assurance',
  'operational',
  'supplier',
]);

const ENDPOINT_ROLE_ALLOWLIST: Record<AiEndpointId, ReadonlySet<StakeholderRole>> = {
  'rmads-crosswalk': new Set(['assurance', 'system_owner', 'sro', 'operational']),
  'soa-draft': new Set(['sro', 'assurance', 'system_owner']),
  'exception-draft': new Set(['system_owner', 'assurance', 'operational']),
  'exception-sro-brief': new Set(['sro', 'assurance', 'system_owner']),
  'vulnerability-triage': new Set(['operational', 'assurance', 'system_owner', 'sro']),
};

export interface GuardrailViolation {
  httpStatus: 400 | 403;
  code: 'INVALID_ROLE' | 'RBAC_DENIED' | 'PROHIBITED_CLASSIFICATION' | 'PAYLOAD_INVALID';
  message: string;
}

/**
 * Scans free-text inputs for UK Government protective markings above OFFICIAL-SENSITIVE
 * (SECRET, TOP SECRET, STRAP, UK EYES ONLY) or legacy HMG Business Impact Levels BIL 4-6.
 * Avoids false positives on lowercase technical terms such as "api secret" or "secret rotation".
 */
export function detectProhibitedClassification(inputText: string): string | null {
  if (!inputText) return null;

  if (/\bTOP[\s_-]*SECRET\b/i.test(inputText)) {
    return 'Detected TOP SECRET protective marking — above portal OFFICIAL-SENSITIVE ceiling.';
  }
  if (/\b(?:UK\s+EYES\s+ONLY|STRAP\s*[1-3]?|(?:UK|MOD|NATO)\s+SECRET)\b/i.test(inputText)) {
    return 'Detected elevated national security caveat (SECRET / STRAP / UK EYES ONLY) — prohibited on standard CAAT portal.';
  }
  if (
    /(?:classification|marking|protective\s+marking|security\s+tier)\s*[:=-]?\s*secret\b/i.test(
      inputText
    )
  ) {
    return 'Detected SECRET classification header — only OFFICIAL and OFFICIAL-SENSITIVE records may be processed.';
  }
  // Standalone uppercase SECRET marking (e.g. "SECRET // UK", "[SECRET]", line/header SECRET)
  if (/\bSECRET\b/.test(inputText) && !/OFFICIAL[\s-]*SENSITIVE/i.test(inputText.replace(/\bSECRET\b/g, ''))) {
    // Allow technical uppercase identifiers like CLIENT_SECRET or AWS_SECRET_ACCESS_KEY
    const strippedTech = inputText.replace(/[A-Z0-9_]*_SECRET(?:_[A-Z0-9_]*)?|SECRET_(?:KEY|ID|NAME|TOKEN|ARN|MANAGER)/g, '');
    if (/\bSECRET\b/.test(strippedTech)) {
      return 'Detected uppercase SECRET protective marking — above portal OFFICIAL-SENSITIVE ceiling.';
    }
  }

  // Legacy HMG Business Impact Levels 4, 5, or 6 (including compound notations like BIL 4-3-2 or BIL 3-4-2)
  const bilMatches = [
    ...inputText.matchAll(
      /\bbil\s*[-:]?\s*([0-6])(?:[-/]([0-6]))?(?:[-/]([0-6]))?\b/gi
    ),
  ];
  for (const m of bilMatches) {
    for (let idx = 1; idx <= 3; idx += 1) {
      if (m[idx] && Number(m[idx]) >= 4) {
        return `Detected legacy BIL ${Number(m[idx])} impact level (maps to SECRET / above OFFICIAL-SENSITIVE) — escalate offline via accreditor channel.`;
      }
    }
  }

  return null;
}

export function authorizeAiEndpoint(
  endpoint: AiEndpointId,
  role: unknown
): GuardrailViolation | null {
  if (typeof role !== 'string' || !VALID_ROLES.has(role)) {
    return {
      httpStatus: 400,
      code: 'INVALID_ROLE',
      message: 'Active stakeholder role header/field is missing or invalid.',
    };
  }
  const typedRole = role as StakeholderRole;
  if (typedRole === 'supplier') {
    return {
      httpStatus: 403,
      code: 'RBAC_DENIED',
      message:
        'External Supplier accounts (DEFSTAN 05-138) are prohibited from invoking internal MOD assurance AI models under least-privilege RBAC.',
    };
  }
  const allowed = ENDPOINT_ROLE_ALLOWLIST[endpoint];
  if (!allowed.has(typedRole)) {
    return {
      httpStatus: 403,
      code: 'RBAC_DENIED',
      message: `Role "${typedRole}" is not authorised to invoke AI endpoint "${endpoint}".`,
    };
  }
  return null;
}

let cachedVertexClient: GoogleGenAI | null = null;
let cachedApiKeyClient: GoogleGenAI | null = null;

function getVertexClient(): GoogleGenAI {
  if (!cachedVertexClient) {
    cachedVertexClient = new GoogleGenAI({
      vertexai: true,
      project: PINNED_GCP_PROJECT,
      location: PINNED_VERTEX_REGION,
    });
  }
  return cachedVertexClient;
}

function getFallbackApiKeyClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') return null;
  if (!cachedApiKeyClient) {
    cachedApiKeyClient = new GoogleGenAI({ apiKey: key });
  }
  return cachedApiKeyClient;
}

export interface GeminiStructuredResult<T> {
  data: T;
  modelId: string;
  region: string;
  provider: 'vertex-ai' | 'gemini-api-fallback';
}

async function generateStructuredJson<T>(
  systemInstruction: string,
  prompt: string,
  responseSchema: Schema
): Promise<GeminiStructuredResult<T>> {
  try {
    const vertex = getVertexClient();
    const response = await vertex.models.generateContent({
      model: PINNED_GEMINI_MODEL,
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema,
      },
    });
    const raw = response.text?.trim() || '{}';
    return {
      data: JSON.parse(raw) as T,
      modelId: PINNED_GEMINI_MODEL,
      region: PINNED_VERTEX_REGION,
      provider: 'vertex-ai',
    };
  } catch (vertexErr) {
    const fallback = getFallbackApiKeyClient();
    if (!fallback) {
      throw vertexErr;
    }
    const response = await fallback.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: {
        systemInstruction,
        temperature: 0.2,
        responseMimeType: 'application/json',
        responseSchema,
      },
    });
    const raw = response.text?.trim() || '{}';
    return {
      data: JSON.parse(raw) as T,
      modelId: 'gemini-2.5-flash',
      region: 'api-key-fallback',
      provider: 'gemini-api-fallback',
    };
  }
}

const PRINCIPLE_METADATA: Record<string, { title: string; defaultEntity: string }> = {
  p1: { title: 'Understand Context', defaultEntity: 'Capability Context & Asset Profile' },
  p2: { title: 'Plan for Security', defaultEntity: 'Living Threat Model & Security Plan' },
  p3: { title: 'Manage Security Risk Continuously', defaultEntity: 'Continuous Risk & SoA Exception Record' },
  p4: { title: 'Implement Proportionate Controls', defaultEntity: 'SbD Control Implementation Record' },
  p5: { title: 'Assure Supply Chain', defaultEntity: 'Supply Chain & DCPP Assurance Record' },
  p6: { title: 'Verify & Test Continuously', defaultEntity: 'Verification & Vulnerability Finding' },
  p7: { title: 'Operate & Monitor Securely', defaultEntity: 'Through-Life Operational & SOC Control' },
};

export interface AiRmadsClauseItem {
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
}

export async function runAiRmadsCrosswalk(params: {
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
}): Promise<GeminiStructuredResult<{ rows: AiRmadsClauseItem[]; executiveNote: string }>> {
  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      executiveNote: {
        type: Type.STRING,
        description: '1-2 sentence assurance summary of the crosswalk mapping results.',
      },
      rows: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            sourceId: {
              type: Type.STRING,
              description: 'Original row id if re-analyzing existing rows, otherwise empty string.',
            },
            rmadsRef: {
              type: Type.STRING,
              description: 'RMADS clause or section reference (e.g. RMADS §4.2).',
            },
            rmadsSection: {
              type: Type.STRING,
              description: 'Concise title of the legacy RMADS section or control topic.',
            },
            legacySummary: {
              type: Type.STRING,
              description: 'Summary of the legacy control statement or risk posture.',
            },
            legacyRating: {
              type: Type.STRING,
              description: 'Legacy status or BIL notation if present, otherwise "Imported".',
            },
            caatPrincipleId: {
              type: Type.STRING,
              enum: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'],
              description: 'Best matching UK MOD Secure by Design principle ID (p1..p7).',
            },
            caatEntity: {
              type: Type.STRING,
              description: 'Target CAAT assurance record entity label.',
            },
            suggestedLevel: {
              type: Type.INTEGER,
              description: 'Suggested CAAT maturity level from 1 (Initial) to 5 (Optimised).',
            },
            confidence: {
              type: Type.INTEGER,
              description: 'Calibrated mapping confidence percentage between 50 and 98.',
            },
            rationale: {
              type: Type.STRING,
              description: 'Concise UK MOD JSP 440 / Secure by Design mapping justification.',
            },
          },
          required: [
            'sourceId',
            'rmadsRef',
            'rmadsSection',
            'legacySummary',
            'legacyRating',
            'caatPrincipleId',
            'caatEntity',
            'suggestedLevel',
            'confidence',
            'rationale',
          ],
        },
      },
    },
    required: ['executiveNote', 'rows'],
  };

  const systemInstruction = `You are a UK Ministry of Defence (MOD) Secure by Design (JSP 440 Leaflet 5C / GovS 007) Cyber Assurance Architect.
Map legacy HMG IS1&2 RMADS clauses onto the 7 MOD Secure by Design principles:
- p1: Understand Context (boundary, assets, classification, BIL->GSC, mission dependencies)
- p2: Plan for Security (threat model, security plan, architecture roadmap)
- p3: Manage Security Risk Continuously (residual risk balance, waivers, living SoA)
- p4: Implement Proportionate Controls (IAM, MFA, encryption, network zoning, hardening)
- p5: Assure Supply Chain (DEFSTAN 05-138, DCPP, SBOM, third-party suppliers)
- p6: Verify & Test Continuously (CHECK ITHC, SAST, DAST, pen-test remediation)
- p7: Operate & Monitor Securely (SyOPs, protective monitoring/SIEM, incident response, backup/decommission)
Use plain, authoritative British English. Never invent classified details.`;

  const prompt =
    params.mode === 'reanalyze'
      ? `Capability: ${params.capabilityName}
Re-analyze the following unmapped or low-confidence legacy RMADS rows and return precise Secure by Design mappings (keep sourceId identical to each input row's id):
${JSON.stringify(params.existingRows ?? [], null, 2)}`
      : `Capability: ${params.capabilityName}
Input format: ${params.importFormat ?? 'narrative'}
Extract each distinct RMADS clause/control/risk item (up to 15 items) from the content below and map each onto p1..p7:
---
${(params.rawContent ?? '').slice(0, 24000)}
---`;

  const res = await generateStructuredJson<{
    executiveNote: string;
    rows: Array<{
      sourceId: string;
      rmadsRef: string;
      rmadsSection: string;
      legacySummary: string;
      legacyRating: string;
      caatPrincipleId: string;
      caatEntity: string;
      suggestedLevel: number;
      confidence: number;
      rationale: string;
    }>;
  }>(systemInstruction, prompt, schema);

  const normalizedRows: AiRmadsClauseItem[] = (res.data.rows ?? []).slice(0, 20).map((r, idx) => {
    const pid = PRINCIPLE_METADATA[r.caatPrincipleId] ? r.caatPrincipleId : 'p4';
    const level = Math.max(1, Math.min(5, Math.round(Number(r.suggestedLevel) || 3)));
    const conf = Math.max(45, Math.min(98, Math.round(Number(r.confidence) || 80)));
    const bilHint = translateBilToGsc(`${r.rmadsSection} ${r.legacySummary} ${r.legacyRating}`);
    const noteParts = [`[AI Crosswalk] ${r.rationale.trim()}`];
    if (bilHint) noteParts.push(bilHint);

    return {
      id: r.sourceId || undefined,
      rmadsRef: (r.rmadsRef || `RMADS §AI.${idx + 1}`).slice(0, 40),
      rmadsSection: (r.rmadsSection || PRINCIPLE_METADATA[pid].title).slice(0, 140),
      legacySummary: (r.legacySummary || 'Extracted legacy RMADS statement.').slice(0, 600),
      legacyRating: (r.legacyRating || 'Imported').slice(0, 60),
      caatPrincipleId: pid,
      caatEntity: (r.caatEntity || PRINCIPLE_METADATA[pid].defaultEntity).slice(0, 120),
      suggestedLevel: level,
      confidence: conf,
      notes: noteParts.join(' · ').slice(0, 500),
    };
  });

  return {
    modelId: res.modelId,
    region: res.region,
    provider: res.provider,
    data: {
      executiveNote: (res.data.executiveNote || 'Semantic RMADS crosswalk completed.').slice(0, 350),
      rows: normalizedRows,
    },
  };
}

export async function runAiSoaDraft(params: {
  capabilityName: string;
  tlb: string;
  classification: string;
  quarter: string;
  overallScore: number;
  targetScore: number;
  compliancePercent: number;
  overdueControls: Array<{ code: string; title: string; status: string; currentLevel: number; targetLevel: number }>;
  openCriticalHighFindings: Array<{ refCode: string; title: string; severity: string; slaDueAt: string }>;
  activeExceptions: Array<{ code: string; controlCode: string; title: string; status: string; expiresAt: string }>;
}): Promise<
  GeminiStructuredResult<{
    residualRiskStatement: string;
    keyConditions: string[];
    recommendedReviewDays: 30 | 60 | 90;
  }>
> {
  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      residualRiskStatement: {
        type: Type.STRING,
        description:
          'Authoritative 3-5 sentence UK MOD Senior Responsible Owner (SRO) Residual Risk Ownership Statement suitable for SHA-256 locking (max 900 chars).',
      },
      keyConditions: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '2-4 specific assurance conditions or follow-up actions before the next review cycle.',
      },
      recommendedReviewDays: {
        type: Type.INTEGER,
        description: 'Recommended review cadence in days: 30, 60, or 90.',
      },
    },
    required: ['residualRiskStatement', 'keyConditions', 'recommendedReviewDays'],
  };

  const systemInstruction = `You are advising a UK MOD Senior Responsible Owner (SRO) endorsing a Living Statement of Assurance (SoA) under JSP 440 Leaflet 5C Secure by Design.
Write concise, plain British English grounded strictly in the quantitative posture, overdue controls, vulnerability exposures, and time-bound waivers supplied. Emphasize continuous risk ownership rather than legacy static accreditation.`;

  const prompt = `Draft a Living Statement of Assurance residual risk ownership statement for:
- Capability: ${params.capabilityName} (${params.tlb}, ${params.classification})
- Reporting Period: ${params.quarter}
- Overall Maturity Score: ${params.overallScore.toFixed(2)} / ${params.targetScore.toFixed(2)} (${params.compliancePercent}% compliant)
- Overdue / Action-Needed Controls: ${JSON.stringify(params.overdueControls.slice(0, 10))}
- Open Critical/High Vulnerabilities: ${JSON.stringify(params.openCriticalHighFindings.slice(0, 10))}
- Active / Pending Waivers: ${JSON.stringify(params.activeExceptions.slice(0, 10))}`;

  const res = await generateStructuredJson<{
    residualRiskStatement: string;
    keyConditions: string[];
    recommendedReviewDays: number;
  }>(systemInstruction, prompt, schema);

  const rawCycle = Number(res.data.recommendedReviewDays);
  const recommendedReviewDays: 30 | 60 | 90 =
    rawCycle <= 45 ? 30 : rawCycle <= 75 ? 60 : 90;

  return {
    modelId: res.modelId,
    region: res.region,
    provider: res.provider,
    data: {
      residualRiskStatement: (res.data.residualRiskStatement || '').trim().slice(0, 950),
      keyConditions: (res.data.keyConditions || []).slice(0, 4).map((c) => c.slice(0, 220)),
      recommendedReviewDays,
    },
  };
}

export async function runAiExceptionDraft(params: {
  capabilityName: string;
  classification: string;
  controlCode: string;
  controlTitle?: string;
  controlRationale?: string;
  deliveryConstraintHint?: string;
}): Promise<
  GeminiStructuredResult<{
    suggestedTitle: string;
    rationale: string;
    compensatingControls: string;
    suggestedDurationDays: number;
  }>
> {
  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      suggestedTitle: {
        type: Type.STRING,
        description: 'Clear, specific waiver title under 140 characters.',
      },
      rationale: {
        type: Type.STRING,
        description:
          'Concrete delivery/engineering constraint explaining why baseline control compliance is deferred and the remediation milestone (max 700 chars).',
      },
      compensatingControls: {
        type: Type.STRING,
        description:
          'Specific technical and procedural compensating controls (e.g., network micro-segmentation, SIEM alerting, MFA, read-only RBAC) reducing residual risk (max 700 chars).',
      },
      suggestedDurationDays: {
        type: Type.INTEGER,
        description: 'Recommended time-bound waiver duration between 14 and 120 days.',
      },
    },
    required: ['suggestedTitle', 'rationale', 'compensatingControls', 'suggestedDurationDays'],
  };

  const systemInstruction = `You are a UK MOD Secure by Design System Owner & Cyber Security Architect preparing a time-bound risk exception (waiver) under JSP 440.
Draft proportionate, technically concrete rationale and compensating controls in British English. Never propose indefinite risk acceptance (must be 14-120 days).`;

  const prompt = `Capability: ${params.capabilityName} (${params.classification})
Target Control: ${params.controlCode}${params.controlTitle ? ` — ${params.controlTitle}` : ''}
Current Control Notes: ${params.controlRationale || 'Baseline gap pending engineering sprint.'}
User Constraint Hint: ${params.deliveryConstraintHint || 'None provided — infer realistic defence digital delivery constraint.'}`;

  const res = await generateStructuredJson<{
    suggestedTitle: string;
    rationale: string;
    compensatingControls: string;
    suggestedDurationDays: number;
  }>(systemInstruction, prompt, schema);

  return {
    modelId: res.modelId,
    region: res.region,
    provider: res.provider,
    data: {
      suggestedTitle: (res.data.suggestedTitle || `Time-bound waiver for ${params.controlCode}`).slice(0, 180),
      rationale: (res.data.rationale || '').slice(0, 900),
      compensatingControls: (res.data.compensatingControls || '').slice(0, 900),
      suggestedDurationDays: Math.max(14, Math.min(180, Math.round(Number(res.data.suggestedDurationDays) || 60))),
    },
  };
}

export async function runAiExceptionSroBrief(params: {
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
}): Promise<
  GeminiStructuredResult<{
    recommendation: 'Approve with Conditions' | 'Request Stronger Controls' | 'Reject';
    residualExposureRating: 'Low' | 'Moderate' | 'Elevated' | 'High';
    advisorySummary: string;
    scrutinyPoints: string[];
  }>
> {
  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      recommendation: {
        type: Type.STRING,
        enum: ['Approve with Conditions', 'Request Stronger Controls', 'Reject'],
      },
      residualExposureRating: {
        type: Type.STRING,
        enum: ['Low', 'Moderate', 'Elevated', 'High'],
      },
      advisorySummary: {
        type: Type.STRING,
        description: '2-3 sentence independent assurance assessment for the SRO.',
      },
      scrutinyPoints: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '2-3 concrete verification questions or conditions for SRO decision-making.',
      },
    },
    required: ['recommendation', 'residualExposureRating', 'advisorySummary', 'scrutinyPoints'],
  };

  const systemInstruction = `You are an independent UK MOD Cyber Assurance Lead briefing a Senior Responsible Owner (SRO) on a pending time-bound risk exception.
Critically evaluate whether the stated compensating controls genuinely bound the threat exposure until expiry. You provide advisory analysis only; the SRO retains sole decision authority.`;

  const prompt = `Capability: ${params.capabilityName} (${params.classification})
Pending Waiver: ${JSON.stringify(params.exception, null, 2)}`;

  const res = await generateStructuredJson<{
    recommendation: 'Approve with Conditions' | 'Request Stronger Controls' | 'Reject';
    residualExposureRating: 'Low' | 'Moderate' | 'Elevated' | 'High';
    advisorySummary: string;
    scrutinyPoints: string[];
  }>(systemInstruction, prompt, schema);

  return {
    modelId: res.modelId,
    region: res.region,
    provider: res.provider,
    data: {
      recommendation: res.data.recommendation,
      residualExposureRating: res.data.residualExposureRating,
      advisorySummary: (res.data.advisorySummary || '').slice(0, 500),
      scrutinyPoints: (res.data.scrutinyPoints || []).slice(0, 4).map((p) => p.slice(0, 220)),
    },
  };
}

export interface SprintTriagePlanResult {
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

export interface FindingPlaybookResult {
  refCode: string;
  mappedControlCode: string;
  rootCauseSummary: string;
  remediationSteps: string[];
  verificationArtifact: string;
  waiverGuidance: string;
}

export async function runAiVulnerabilityTriage(params: {
  capabilityName: string;
  mode: 'sprint_plan' | 'finding_playbook';
  todayIso: string;
  findings?: Array<{
    refCode: string;
    title: string;
    source: string;
    severity: string;
    cve: string;
    status: string;
    slaDueAt: string;
  }>;
  finding?: {
    refCode: string;
    title: string;
    source: string;
    severity: string;
    cve: string;
    status: string;
    slaDueAt: string;
  };
}): Promise<GeminiStructuredResult<SprintTriagePlanResult | FindingPlaybookResult>> {
  const systemInstruction = `You are a UK MOD Operational Cyber Vulnerability & CHECK ITHC Remediation Lead working within Secure by Design (controls SBD-1.1 through SBD-7.3).
Provide actionable engineering remediation guidance in plain British English, prioritising SLA-breached and Critical/High exploitable findings.`;

  if (params.mode === 'sprint_plan') {
    const schema: Schema = {
      type: Type.OBJECT,
      properties: {
        executiveSummary: {
          type: Type.STRING,
          description: '2-3 sentence sprint burn-down assessment highlighting SLA breaches and critical risks.',
        },
        systemicThemes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: '2-3 cross-cutting root cause patterns across the open backlog.',
        },
        prioritizedActions: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              refCode: { type: Type.STRING },
              priorityRank: { type: Type.INTEGER },
              mappedControlCode: {
                type: Type.STRING,
                description: 'Related SbD control code (e.g. SBD-4.1, SBD-5.2, SBD-6.1).',
              },
              rationale: { type: Type.STRING },
              immediateAction: { type: Type.STRING },
            },
            required: ['refCode', 'priorityRank', 'mappedControlCode', 'rationale', 'immediateAction'],
          },
        },
      },
      required: ['executiveSummary', 'systemicThemes', 'prioritizedActions'],
    };

    const prompt = `Capability: ${params.capabilityName}
Reference Date: ${params.todayIso}
Active Vulnerability Findings:
${JSON.stringify((params.findings ?? []).slice(0, 20), null, 2)}

Produce a prioritized sprint remediation sequence (top 5 items max) and identify systemic engineering themes.`;

    const res = await generateStructuredJson<SprintTriagePlanResult>(
      systemInstruction,
      prompt,
      schema
    );
    return {
      modelId: res.modelId,
      region: res.region,
      provider: res.provider,
      data: {
        executiveSummary: (res.data.executiveSummary || '').slice(0, 500),
        systemicThemes: (res.data.systemicThemes || []).slice(0, 4).map((t) => t.slice(0, 200)),
        prioritizedActions: (res.data.prioritizedActions || []).slice(0, 6).map((a, i) => ({
          refCode: (a.refCode || '').slice(0, 40),
          priorityRank: Number(a.priorityRank) || i + 1,
          mappedControlCode: (a.mappedControlCode || 'SBD-6.1').slice(0, 24),
          rationale: (a.rationale || '').slice(0, 240),
          immediateAction: (a.immediateAction || '').slice(0, 240),
        })),
      },
    };
  }

  const schema: Schema = {
    type: Type.OBJECT,
    properties: {
      refCode: { type: Type.STRING },
      mappedControlCode: {
        type: Type.STRING,
        description: 'Primary MOD Secure by Design control code impacted (e.g. SBD-4.2, SBD-6.1).',
      },
      rootCauseSummary: {
        type: Type.STRING,
        description: 'Concise technical explanation of exposure and operational impact.',
      },
      remediationSteps: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: '3-4 concrete engineering remediation steps.',
      },
      verificationArtifact: {
        type: Type.STRING,
        description: 'Specific assurance evidence artefact required to close the finding in CAAT.',
      },
      waiverGuidance: {
        type: Type.STRING,
        description: 'When a temporary time-bound exception is acceptable and required compensating controls.',
      },
    },
    required: [
      'refCode',
      'mappedControlCode',
      'rootCauseSummary',
      'remediationSteps',
      'verificationArtifact',
      'waiverGuidance',
    ],
  };

  const prompt = `Capability: ${params.capabilityName}
Reference Date: ${params.todayIso}
Target Finding:
${JSON.stringify(params.finding ?? {}, null, 2)}

Provide a concrete remediation playbook, mapped SbD control code, verification evidence artefact, and time-bound waiver guidance.`;

  const res = await generateStructuredJson<FindingPlaybookResult>(
    systemInstruction,
    prompt,
    schema
  );
  return {
    modelId: res.modelId,
    region: res.region,
    provider: res.provider,
    data: {
      refCode: (res.data.refCode || params.finding?.refCode || '').slice(0, 40),
      mappedControlCode: (res.data.mappedControlCode || 'SBD-6.1').slice(0, 24),
      rootCauseSummary: (res.data.rootCauseSummary || '').slice(0, 400),
      remediationSteps: (res.data.remediationSteps || []).slice(0, 5).map((s) => s.slice(0, 240)),
      verificationArtifact: (res.data.verificationArtifact || '').slice(0, 220),
      waiverGuidance: (res.data.waiverGuidance || '').slice(0, 320),
    },
  };
}
