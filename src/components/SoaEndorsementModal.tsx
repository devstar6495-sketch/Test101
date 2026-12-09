import React, { useEffect, useState } from 'react';
import { Loader2, Sparkles, X } from 'lucide-react';
import { ROLE_META } from '../data/caatSeed';
import {
  AiAdvisoryType,
  CapabilityWorkspace,
  StakeholderRole,
} from '../types/caat';
import { canRolePerform, computeOverallMaturity } from '../utils/maturityCalc';
import { AiApiError, fetchAiSoaDraft } from '../lib/aiClient';

export interface RecordAiAdvisoryInput {
  advisoryType: AiAdvisoryType;
  targetRef: string;
  modelId: string;
  region: string;
  summary: string;
  payload: unknown;
}

interface SoaEndorsementModalProps {
  open: boolean;
  onClose: () => void;
  workspace: CapabilityWorkspace;
  activeRole: StakeholderRole;
  onEndorseSoa: (payload: {
    signerName: string;
    signerTitle: string;
    residualRiskNotes: string;
    reviewCycleDays: number;
    quarter: string;
  }) => Promise<void>;
  onRecordDeniedAction: (
    action: string,
    entityType: string,
    entityRef: string,
    summary: string
  ) => void;
  onRecordAiAdvisory: (input: RecordAiAdvisoryInput) => void;
}

export const SoaEndorsementModal: React.FC<SoaEndorsementModalProps> = ({
  open,
  onClose,
  workspace,
  activeRole,
  onEndorseSoa,
  onRecordDeniedAction,
  onRecordAiAdvisory,
}) => {
  const [quarterLabel, setQuarterLabel] = useState('Q4 2026');
  const [reviewCycle, setReviewCycle] = useState(90);
  const [signerName, setSignerName] = useState(workspace.meta.sroName);
  const [signerTitle, setSignerTitle] = useState('Senior Responsible Owner (SRO)');
  const [residualNotes, setResidualNotes] = useState(
    'Accepted time-bound residual risks across open SBD gaps subject to fortnightly remediation burn-down.'
  );
  const [keyConditions, setKeyConditions] = useState<string[]>([]);
  const [aiAttribution, setAiAttribution] = useState<string | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [soaSubmitting, setSoaSubmitting] = useState(false);
  const [soaError, setSoaError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setSignerName(workspace.meta.sroName);
      setSoaError(null);
    }
  }, [open, workspace.meta.sroName]);

  if (!open) return null;

  const summary = computeOverallMaturity(workspace.principles);
  const canSignOff = canRolePerform(activeRole, 'sign_off_soa');
  const canDraftAi = canRolePerform(activeRole, 'view_risk_balance');

  const handleAiDraft = async () => {
    setSoaError(null);
    if (!canDraftAi) {
      onRecordDeniedAction(
        'AI_SOA_DRAFT',
        'StatementOfAssurance',
        quarterLabel,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to invoke AI Statement of Assurance drafter.`
      );
      setSoaError('AI Statement of Assurance drafting is restricted to SRO, Assurance Team, and System Owner roles.');
      return;
    }

    setDraftBusy(true);
    try {
      const overdueControls = workspace.principles
        .flatMap((p) => p.controls)
        .filter((c) => c.status === 'Overdue' || c.status === 'Action Needed')
        .map((c) => ({
          code: c.code,
          title: c.title,
          status: c.status,
          currentLevel: c.currentLevel,
          targetLevel: c.targetLevel,
        }));

      const openCriticalHighFindings = workspace.findings
        .filter(
          (f) =>
            (f.status === 'Open' || f.status === 'In Progress') &&
            (f.severity === 'Critical' || f.severity === 'High')
        )
        .map((f) => ({
          refCode: f.refCode,
          title: f.title,
          severity: f.severity,
          slaDueAt: f.slaDueAt,
        }));

      const activeExceptions = workspace.exceptions
        .filter((e) => e.status === 'Approved' || e.status === 'Pending')
        .map((e) => ({
          code: e.code,
          controlCode: e.controlCode,
          title: e.title,
          status: e.status,
          expiresAt: e.expiresAt,
        }));

      const res = await fetchAiSoaDraft(activeRole, {
        capabilityName: workspace.meta.name,
        tlb: workspace.meta.tlb,
        classification: workspace.meta.classification,
        quarter: quarterLabel.trim() || 'Q4 2026',
        overallScore: summary.overallScore,
        targetScore: summary.targetScore,
        compliancePercent: summary.compliancePercent,
        overdueControls,
        openCriticalHighFindings,
        activeExceptions,
      });

      setResidualNotes(res.data.residualRiskStatement);
      setKeyConditions(res.data.keyConditions);
      setReviewCycle(res.data.recommendedReviewDays);
      setAiAttribution(`Drafted via ${res.modelId} (${res.region}) — review and edit before SRO sign-off.`);

      onRecordAiAdvisory({
        advisoryType: 'soa_draft',
        targetRef: quarterLabel.trim() || 'Q4 2026',
        modelId: res.modelId,
        region: res.region,
        summary: `Generated living SoA residual risk draft (${res.data.recommendedReviewDays}d cadence) for ${workspace.meta.name}.`,
        payload: res.data,
      });
    } catch (err) {
      if (err instanceof AiApiError && (err.status === 403 || err.code === 'PROHIBITED_CLASSIFICATION')) {
        onRecordDeniedAction(
          'AI_SOA_DRAFT',
          'StatementOfAssurance',
          quarterLabel,
          err.message
        );
      }
      setSoaError(err instanceof Error ? err.message : 'Could not generate AI SoA draft.');
    } finally {
      setDraftBusy(false);
    }
  };

  const handleSubmitSoa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSignOff) {
      onRecordDeniedAction(
        'ENDORSE_SOA',
        'StatementOfAssurance',
        quarterLabel,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to endorse living Statement of Assurance.`
      );
      setSoaError('Only the Senior Responsible Owner (SRO) is authorised to endorse a Statement of Assurance.');
      return;
    }
    if (signerName.trim().length < 3) {
      setSoaError('Enter the full name and rank/grade of the endorsing SRO.');
      return;
    }
    if (residualNotes.trim().length < 10) {
      setSoaError('Provide a concise residual risk ownership statement (at least 10 characters).');
      return;
    }
    setSoaError(null);
    setSoaSubmitting(true);
    try {
      await onEndorseSoa({
        signerName: signerName.trim(),
        signerTitle: signerTitle.trim() || 'Senior Responsible Owner (SRO)',
        residualRiskNotes: residualNotes.trim(),
        reviewCycleDays: reviewCycle,
        quarter: quarterLabel.trim() || 'Q4 2026',
      });
      onClose();
    } finally {
      setSoaSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0b0c0c]/45 flex items-center justify-center p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label="Statement of Assurance Endorsement"
    >
      <div className="bg-white border border-[#E2E6EC] max-w-xl w-full max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-4 border-b border-[#E2E6EC] flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-[#0b0c0c]">
              Living Statement of Assurance (SoA)
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              MOD Secure by Design living risk-ownership record — not a static RMADS certificate
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1 text-[#64748B] hover:text-[#0b0c0c]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmitSoa} className="p-6 space-y-4">
          <div className="grid grid-cols-3 border border-[#E2E6EC] divide-x divide-[#E2E6EC] text-xs bg-[#f3f2f1]">
            <div className="p-3">
              <div className="text-[#64748B]">Maturity</div>
              <div className="font-mono font-bold text-[#0b0c0c] mt-0.5 tabular-nums">
                {summary.overallScore.toFixed(2)} / {summary.targetScore.toFixed(2)}
              </div>
            </div>
            <div className="p-3">
              <div className="text-[#64748B]">Compliance</div>
              <div className="font-mono font-bold text-[#0b0c0c] mt-0.5 tabular-nums">
                {summary.compliancePercent}%
              </div>
            </div>
            <div className="p-3">
              <div className="text-[#64748B]">Overdue</div>
              <div
                className={`font-mono font-bold mt-0.5 tabular-nums ${
                  summary.overdueControls > 0 ? 'text-[#d4351c]' : 'text-[#00703c]'
                }`}
              >
                {summary.overdueControls} controls
              </div>
            </div>
          </div>

          {!canSignOff && (
            <div className="bg-[#f3f2f1] border border-[#CBD3DE] px-3.5 py-2.5 text-xs text-[#475569]">
              Viewing as <strong className="text-[#0b0c0c]">{ROLE_META[activeRole].label}</strong>.{' '}
              {canDraftAi
                ? 'You may prepare an AI-assisted residual risk draft, but formal SHA-256 endorsement requires the Senior Responsible Owner (SRO) role.'
                : 'Formal endorsement is restricted to the Senior Responsible Owner (SRO) role.'}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="soa-quarter" className="block text-xs font-semibold text-[#0b0c0c]">
                Assessment Cycle
              </label>
              <input
                id="soa-quarter"
                type="text"
                value={quarterLabel}
                onChange={(e) => setQuarterLabel(e.target.value)}
                disabled={!canSignOff && !canDraftAi}
                maxLength={24}
                className="mt-1 w-full px-3 py-2 text-sm border border-[#CBD3DE] disabled:bg-[#f3f2f1]"
              />
            </div>
            <div>
              <label htmlFor="soa-cycle" className="block text-xs font-semibold text-[#0b0c0c]">
                Review Cadence (Days)
              </label>
              <select
                id="soa-cycle"
                value={reviewCycle}
                onChange={(e) => setReviewCycle(Number(e.target.value))}
                disabled={!canSignOff && !canDraftAi}
                className="mt-1 w-full px-3 py-2 text-sm border border-[#CBD3DE] disabled:bg-[#f3f2f1]"
              >
                <option value={30}>30 days (Elevated risk)</option>
                <option value={60}>60 days (Beta delivery)</option>
                <option value={90}>90 days (Quarterly standard)</option>
                <option value={180}>180 days (Mature Level 4+)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="soa-name" className="block text-xs font-semibold text-[#0b0c0c]">
                Endorsing SRO Name &amp; Rank
              </label>
              <input
                id="soa-name"
                type="text"
                value={signerName}
                onChange={(e) => setSignerName(e.target.value)}
                disabled={!canSignOff}
                maxLength={120}
                className="mt-1 w-full px-3 py-2 text-sm border border-[#CBD3DE] disabled:bg-[#f3f2f1]"
              />
            </div>
            <div>
              <label htmlFor="soa-title" className="block text-xs font-semibold text-[#0b0c0c]">
                Appointment / Title
              </label>
              <input
                id="soa-title"
                type="text"
                value={signerTitle}
                onChange={(e) => setSignerTitle(e.target.value)}
                disabled={!canSignOff}
                maxLength={120}
                className="mt-1 w-full px-3 py-2 text-sm border border-[#CBD3DE] disabled:bg-[#f3f2f1]"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="soa-notes" className="block text-xs font-semibold text-[#0b0c0c]">
                Residual Risk Ownership Statement
              </label>
              <button
                type="button"
                onClick={handleAiDraft}
                disabled={draftBusy}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-[#1d70b8] bg-[#f4f8fb] border border-[#1d70b8]/40 hover:bg-[#e2eef8] disabled:opacity-60"
              >
                {draftBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                {draftBusy ? 'Synthesising Posture...' : 'AI Draft Residual Risk Statement'}
              </button>
            </div>
            <textarea
              id="soa-notes"
              rows={4}
              value={residualNotes}
              onChange={(e) => setResidualNotes(e.target.value)}
              disabled={!canSignOff && !canDraftAi}
              maxLength={2000}
              className="mt-1.5 w-full px-3 py-2 text-sm border border-[#CBD3DE] disabled:bg-[#f3f2f1]"
            />
            {aiAttribution && (
              <p className="mt-1 text-[11px] text-[#1d70b8] font-medium">
                {aiAttribution}
              </p>
            )}
          </div>

          {keyConditions.length > 0 && (
            <div className="bg-[#f4f8fb] border border-[#CBD3DE] p-3 space-y-1.5">
              <div className="text-xs font-semibold text-[#0b0c0c]">
                Recommended Assurance Conditions Prior to Next Review
              </div>
              <ul className="list-disc pl-4 space-y-1 text-xs text-[#334155]">
                {keyConditions.map((cond, idx) => (
                  <li key={idx}>{cond}</li>
                ))}
              </ul>
            </div>
          )}

          {soaError && (
            <p role="alert" className="text-xs font-medium text-[#d4351c]">
              {soaError}
            </p>
          )}

          <div className="pt-3 border-t border-[#E2E6EC] flex items-center justify-between gap-2">
            <span className="text-[11px] text-[#64748B]">
              Generates immutable SHA-256 snapshot digest in SoA Archive.
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1]"
              >
                Close
              </button>
              {canSignOff && (
                <button
                  type="submit"
                  disabled={soaSubmitting}
                  className="px-4 py-2 text-xs font-medium text-white bg-[#1d70b8] hover:bg-[#003078] disabled:opacity-60 whitespace-nowrap"
                >
                  {soaSubmitting ? 'Locking...' : 'Endorse & Lock SoA'}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
