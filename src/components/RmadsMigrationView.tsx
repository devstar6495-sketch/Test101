import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCheck,
  CheckCircle2,
  Download,
  Loader2,
  Lock,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  PRINCIPLE_TEMPLATES,
  ROLE_META,
  SAMPLE_RMADS_CSV,
  SAMPLE_RMADS_NARRATIVE,
  TODAY_ISO,
} from '../data/caatSeed';
import { AiApiError, fetchAiRmadsCrosswalk } from '../lib/aiClient';
import {
  MappingStatus,
  RmadsMappingRow,
  StakeholderRole,
} from '../types/caat';
import { canRolePerform } from '../utils/maturityCalc';
import {
  computeMigrationSummary,
  exportCaatBundleCsv,
  exportCaatBundleJson,
  parseRmadsCsv,
  parseRmadsJson,
  parseRmadsNarrativeText,
  translateBilToGsc,
} from '../utils/rmadsMapper';
import { downloadTextFile } from '../utils/exportFile';
import { DefenceImageBanner } from './DefenceImageBanner';
import { RecordAiAdvisoryInput } from './SoaEndorsementModal';

interface RmadsMigrationViewProps {
  capabilityName: string;
  rows: RmadsMappingRow[];
  activeRole: StakeholderRole;
  onUpdateRow: (id: string, patch: Partial<RmadsMappingRow>) => void;
  onBulkApproveHighConfidence: () => void;
  onAddImportedRows: (newRows: RmadsMappingRow[], sourceMode: string) => void;
  onResetRows: () => void;
  onApplyToDashboard: () => number;
  onRecordDeniedAction: (action: string, entityType: string, entityRef: string, summary: string) => void;
  onRecordAiAdvisory: (input: RecordAiAdvisoryInput) => void;
  onOpenStrategyDocs: () => void;
}

const SAMPLE_RMADS_JSON = JSON.stringify(
  [
    {
      rmadsRef: 'RMADS §4.8',
      rmadsSection: 'Zero-Trust Network Zoning Annex',
      legacySummary: 'Micro-segmented VPC enclaves separating telemetry ingestion from core datastore.',
      legacyRating: 'Compliant',
    },
    {
      rmadsRef: 'RMADS §8.9',
      rmadsSection: 'Legacy Batch Waiver Addendum',
      legacySummary: 'Temporary exception for XML signing library pending sprint 54 library upgrade.',
      legacyRating: 'Action Required',
    },
  ],
  null,
  2
);

function getStatusTextStyle(status: MappingStatus): string {
  switch (status) {
    case 'Approved':
      return 'text-[#00703c] font-semibold';
    case 'Review Needed':
      return 'text-[#B45309] font-semibold';
    case 'Unmapped':
      return 'text-[#d4351c] font-semibold';
  }
}

export const RmadsMigrationView: React.FC<RmadsMigrationViewProps> = ({
  capabilityName,
  rows,
  activeRole,
  onUpdateRow,
  onBulkApproveHighConfidence,
  onAddImportedRows,
  onResetRows,
  onApplyToDashboard,
  onRecordDeniedAction,
  onRecordAiAdvisory,
  onOpenStrategyDocs,
}) => {
  const [importMode, setImportMode] = useState<'csv' | 'json' | 'narrative'>('csv');
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [aiIngestBusy, setAiIngestBusy] = useState(false);
  const [aiReanalyzeBusy, setAiReanalyzeBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const canApprove = canRolePerform(activeRole, 'approve_rmads_migration');

  const summary = useMemo(() => computeMigrationSummary(rows), [rows]);

  const lowConfidenceOrUnmapped = useMemo(
    () => rows.filter((r) => r.status === 'Unmapped' || (r.status !== 'Approved' && r.confidence < 80)),
    [rows]
  );

  const filteredRows = useMemo(
    () =>
      statusFilter === 'all'
        ? rows
        : rows.filter((r) => r.status === statusFilter),
    [rows, statusFilter]
  );

  if (activeRole === 'supplier') {
    return (
      <div className="bg-white border border-[#E2E6EC] p-10 text-center space-y-3">
        <Lock className="w-6 h-6 text-[#1d70b8] mx-auto" aria-hidden="true" />
        <h1 className="text-lg font-bold text-[#0b0c0c]">
          Internal Migration Workbench
        </h1>
        <p className="text-sm text-[#475569] max-w-md mx-auto">
          Legacy RMADS-to-CAAT crosswalk ingestion is restricted to internal MOD System Owners, Assurance Leads, and SRO reviewers.
        </p>
      </div>
    );
  }

  const handleLoadSample = () => {
    setImportError(null);
    if (importMode === 'csv') setImportText(SAMPLE_RMADS_CSV);
    else if (importMode === 'json') setImportText(SAMPLE_RMADS_JSON);
    else setImportText(SAMPLE_RMADS_NARRATIVE);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setImportError('File exceeds 2 MB browser parsing limit.');
      return;
    }
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.json')) setImportMode('json');
    else if (lower.endsWith('.csv')) setImportMode('csv');
    else setImportMode('narrative');

    const reader = new FileReader();
    reader.onload = () => {
      setImportText(String(reader.result ?? ''));
      setImportError(null);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const runDeterministicParse = (fallbackReason?: string) => {
    const result =
      importMode === 'csv'
        ? parseRmadsCsv(importText)
        : importMode === 'json'
          ? parseRmadsJson(importText)
          : parseRmadsNarrativeText(importText);

    if (result.error) {
      setImportError(result.error);
      return;
    }
    onAddImportedRows(result.rows, `${importMode.toUpperCase()}-RULES`);
    setBannerMessage(
      fallbackReason
        ? `${fallbackReason} Staged ${result.rows.length} record${result.rows.length === 1 ? '' : 's'} via deterministic keyword crosswalk.`
        : `Staged ${result.rows.length} legacy RMADS record${result.rows.length === 1 ? '' : 's'} with deterministic keyword rules and BIL→GSC hints.`
    );
    setImportText('');
  };

  const handleParseAndStage = () => {
    setImportError(null);
    setBannerMessage(null);
    if (!importText.trim()) {
      setImportError('Paste legacy RMADS content or upload a .csv / .json / .txt file first.');
      return;
    }
    runDeterministicParse();
  };

  const handleAiCrosswalkIngest = async () => {
    setImportError(null);
    setBannerMessage(null);
    if (!importText.trim()) {
      setImportError('Paste legacy RMADS content or upload a .csv / .json / .txt file first.');
      return;
    }

    setAiIngestBusy(true);
    try {
      const res = await fetchAiRmadsCrosswalk(activeRole, {
        capabilityName,
        mode: 'ingest',
        importFormat: importMode,
        rawContent: importText,
      });

      if (res.data.rows.length === 0) {
        runDeterministicParse('No distinct clauses returned by AI.');
        return;
      }

      const nowTs = Date.now();
      const stagedRows: RmadsMappingRow[] = res.data.rows.map((r, idx) => ({
        id: `rm-ai-${nowTs}-${idx + 1}`,
        rmadsRef: r.rmadsRef,
        rmadsSection: r.rmadsSection,
        legacySummary: r.legacySummary,
        legacyRating: r.legacyRating,
        caatPrincipleId: r.caatPrincipleId,
        caatEntity: r.caatEntity,
        suggestedLevel: r.suggestedLevel,
        confidence: r.confidence,
        // Strictly stage as Review Needed so human Assurance Lead retains approval gate
        status: 'Review Needed',
        notes: r.notes,
      }));

      onAddImportedRows(stagedRows, `AI-${importMode.toUpperCase()}`);
      onRecordAiAdvisory({
        advisoryType: 'rmads_crosswalk',
        targetRef: `${importMode.toUpperCase()}-INGEST`,
        modelId: res.modelId,
        region: res.region,
        summary: `AI semantic crosswalk mapped ${stagedRows.length} RMADS clause${stagedRows.length === 1 ? '' : 's'} onto SbD principles (staged as Review Needed).`,
        payload: res.data,
      });
      setBannerMessage(
        `${res.data.executiveNote} Staged ${stagedRows.length} clause${stagedRows.length === 1 ? '' : 's'} as "Review Needed" (${res.modelId} · ${res.region}).`
      );
      setImportText('');
    } catch (err) {
      if (err instanceof AiApiError) {
        if (err.status === 403 || err.code === 'PROHIBITED_CLASSIFICATION') {
          onRecordDeniedAction(
            'AI_RMADS_CROSSWALK',
            'RmadsMapping',
            capabilityName,
            err.message
          );
          setImportError(err.message);
          return;
        }
        if (err.status >= 500) {
          runDeterministicParse('Vertex AI temporarily unreachable — automatic deterministic fallback applied.');
          return;
        }
      }
      setImportError(err instanceof Error ? err.message : 'AI RMADS crosswalk failed.');
    } finally {
      setAiIngestBusy(false);
    }
  };

  const handleAiReanalyzeRows = async () => {
    setImportError(null);
    setBannerMessage(null);
    if (!canApprove) {
      onRecordDeniedAction(
        'AI_RMADS_REANALYZE',
        'RmadsMapping',
        capabilityName,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to batch-update staged RMADS crosswalk rows.`
      );
      setBannerMessage('Re-analysis denied and logged: requires Assurance Team or System Owner role.');
      return;
    }
    if (lowConfidenceOrUnmapped.length === 0) {
      setBannerMessage('No Unmapped or low-confidence (<80%) rows require AI re-analysis.');
      return;
    }

    setAiReanalyzeBusy(true);
    try {
      const targetSlice = lowConfidenceOrUnmapped.slice(0, 15);
      const res = await fetchAiRmadsCrosswalk(activeRole, {
        capabilityName,
        mode: 'reanalyze',
        existingRows: targetSlice.map((r) => ({
          id: r.id,
          rmadsRef: r.rmadsRef,
          rmadsSection: r.rmadsSection,
          legacySummary: r.legacySummary,
          legacyRating: r.legacyRating,
        })),
      });

      let updatedCount = 0;
      for (const item of res.data.rows) {
        const matched =
          targetSlice.find((t) => t.id === item.id) ||
          targetSlice.find((t) => t.rmadsRef === item.rmadsRef);
        if (matched) {
          onUpdateRow(matched.id, {
            caatPrincipleId: item.caatPrincipleId,
            caatEntity: item.caatEntity,
            suggestedLevel: item.suggestedLevel,
            confidence: item.confidence,
            status: 'Review Needed',
            notes: item.notes,
          });
          updatedCount += 1;
        }
      }

      onRecordAiAdvisory({
        advisoryType: 'rmads_crosswalk',
        targetRef: 'REANALYZE-QUEUE',
        modelId: res.modelId,
        region: res.region,
        summary: `Re-analyzed ${updatedCount} unmapped/low-confidence RMADS row${updatedCount === 1 ? '' : 's'} (staged as Review Needed).`,
        payload: res.data,
      });

      setBannerMessage(
        `AI re-analyzed ${updatedCount} row${updatedCount === 1 ? '' : 's'} (${res.modelId} · ${res.region}). All updated rows remain in "Review Needed" for human sign-off.`
      );
    } catch (err) {
      if (err instanceof AiApiError && (err.status === 403 || err.code === 'PROHIBITED_CLASSIFICATION')) {
        onRecordDeniedAction('AI_RMADS_REANALYZE', 'RmadsMapping', capabilityName, err.message);
      }
      setBannerMessage(
        err instanceof Error ? err.message : 'Could not re-analyze RMADS rows via Vertex AI.'
      );
    } finally {
      setAiReanalyzeBusy(false);
    }
  };

  const handlePromote = () => {
    if (!canApprove) {
      onRecordDeniedAction(
        'PROMOTE_RMADS_MIGRATION',
        'RmadsMapping',
        capabilityName,
        `Blocked ${ROLE_META[activeRole].shortLabel} attempt to promote RMADS records to live controls.`
      );
      setBannerMessage('Promotion denied and logged: requires Assurance Team or System Owner role.');
      return;
    }
    const added = onApplyToDashboard();
    if (added === 0) {
      setBannerMessage(
        'All Approved RMADS mappings are already present on the live dashboard (idempotent key deduplication active).'
      );
    } else {
      setBannerMessage(
        `Promoted ${added} approved RMADS control${added === 1 ? '' : 's'} into the live capability dashboard.`
      );
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <DefenceImageBanner
        imageKey="land"
        compact
        title="RMADS → CAAT Migration Workbench"
        subtitle="Ingest legacy HMG IS1&2 RMADS spreadsheets, JSON packages, or DOCX/PDF narrative sections. Semantic Gemini 3.5 crosswalk maps clauses onto the 7 MOD Secure by Design principles with human approval gating and BIL→GSC checks."
        actions={
          <>
            <button
              type="button"
              onClick={onOpenStrategyDocs}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 whitespace-nowrap shrink-0"
            >
              Migration Strategy
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  `caat-rmads-bundle-${TODAY_ISO}.json`,
                  exportCaatBundleJson(rows, capabilityName),
                  'application/json;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              OSCAL JSON
            </button>
            <button
              type="button"
              onClick={() =>
                downloadTextFile(
                  `caat-rmads-crosswalk-${TODAY_ISO}.csv`,
                  exportCaatBundleCsv(rows),
                  'text/csv;charset=utf-8'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#0E223D]/70 border border-white/35 hover:bg-white/15 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              CSV
            </button>
            <button
              type="button"
              onClick={handlePromote}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#1d70b8] bg-white hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              Apply to Dashboard
            </button>
          </>
        }
      />

      {/* Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-[#E2E6EC] divide-y lg:divide-y-0 divide-x divide-[#E2E6EC] tabular-nums">
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Staged Records</div>
          <div className="mt-1 text-xl font-bold text-[#0b0c0c]">{summary.total}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Approved</div>
          <div className="mt-1 text-xl font-bold text-[#00703c]">{summary.approved}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Review Needed</div>
          <div className="mt-1 text-xl font-bold text-[#B45309]">{summary.reviewNeeded}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Unmapped</div>
          <div className="mt-1 text-xl font-bold text-[#d4351c]">{summary.unmapped}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Mean Confidence</div>
          <div className="mt-1 text-xl font-bold text-[#1d70b8]">
            {summary.averageConfidence}%{' '}
            <span className="text-xs font-normal text-[#64748B]">({summary.coveredPrinciples}/7 SbD)</span>
          </div>
        </div>
      </section>

      {bannerMessage && (
        <div className="bg-white border border-[#1d70b8] px-5 py-3 text-xs text-[#0b0c0c] flex items-center justify-between gap-3">
          <span>{bannerMessage}</span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="text-[#64748B] hover:text-[#0b0c0c] font-medium shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Multi-Format Ingestion Panel */}
      <section className="bg-white border border-[#E2E6EC] p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="RMADS input format">
            {(
              [
                { id: 'csv', label: 'CSV / XLSX Export' },
                { id: 'json', label: 'JSON / OSCAL' },
                { id: 'narrative', label: 'Narrative Text (DOCX / PDF)' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={importMode === tab.id}
                onClick={() => {
                  setImportMode(tab.id);
                  setImportError(null);
                }}
                className={`px-3 py-1.5 text-xs font-medium border whitespace-nowrap ${
                  importMode === tab.id
                    ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                    : 'bg-white text-[#475569] border-[#E2E6EC] hover:border-[#CBD3DE]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleLoadSample}
              className="px-3 py-1.5 text-xs font-medium text-[#1d70b8] bg-[#f4f8fb] hover:bg-[#E2E8F0] whitespace-nowrap"
            >
              Load Sample {importMode.toUpperCase()}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.json,.txt,.md"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Upload File
            </button>
          </div>
        </div>

        <textarea
          rows={5}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          placeholder={
            importMode === 'csv'
              ? 'rmadsRef,rmadsSection,legacySummary,legacyRating'
              : importMode === 'json'
                ? '[{"rmadsRef":"RMADS §4.2","rmadsSection":"...","legacySummary":"...","legacyRating":"..."}]'
                : 'RMADS §2.3 — Business Impact Level Assessment\nPaste DOCX/PDF narrative sections starting with heading numbers...'
          }
          className="w-full p-3 font-mono text-xs text-[#0b0c0c] bg-[#f3f2f1] border border-[#CBD3DE] focus:outline-none focus:border-[#1d70b8]"
        />

        {importError && (
          <p role="alert" className="text-xs font-medium text-[#d4351c]">
            {importError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#64748B]">
            Pre-flight guardrail blocks BIL 4–6 / SECRET inputs; AI mappings stage as &ldquo;Review Needed&rdquo; with automatic deterministic fallback.
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleParseAndStage}
              disabled={aiIngestBusy}
              className="px-3.5 py-2 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] disabled:opacity-60 whitespace-nowrap"
            >
              Rule-Based Parse
            </button>
            <button
              type="button"
              onClick={handleAiCrosswalkIngest}
              disabled={aiIngestBusy}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1d70b8] hover:bg-[#003078] disabled:opacity-60 whitespace-nowrap"
            >
              {aiIngestBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {aiIngestBusy ? 'Mapping with Gemini 3.5...' : 'AI Semantic Crosswalk'}
            </button>
          </div>
        </div>
      </section>

      {/* Crosswalk Review Table */}
      <section className="bg-white border border-[#E2E6EC]">
        <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'Approved', 'Review Needed', 'Unmapped'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium border whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                    : 'bg-white text-[#475569] border-[#E2E6EC]'
                }`}
              >
                {st === 'all' ? `All (${rows.length})` : st}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleAiReanalyzeRows}
              disabled={aiReanalyzeBusy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1d70b8] bg-[#f4f8fb] border border-[#1d70b8]/40 hover:bg-[#e2eef8] disabled:opacity-60 whitespace-nowrap"
            >
              {aiReanalyzeBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {aiReanalyzeBusy
                ? 'Re-analyzing...'
                : `AI Re-analyze Unmapped / <80% (${lowConfidenceOrUnmapped.length})`}
            </button>
            {canApprove && (
              <button
                type="button"
                onClick={() => {
                  onBulkApproveHighConfidence();
                  setBannerMessage('Approved all staged rows with confidence ≥ 70%.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#00703c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
                Approve ≥70%
              </button>
            )}
            <button
              type="button"
              onClick={onResetRows}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#475569] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset Queue
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-xs text-[#475569]">
                <th className="py-2.5 px-6 font-semibold whitespace-nowrap">RMADS Ref</th>
                <th className="py-2.5 px-4 font-semibold min-w-[260px]">Legacy Section &amp; Summary</th>
                <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Target SbD Principle</th>
                <th className="py-2.5 px-3 font-semibold text-center whitespace-nowrap">Baseline</th>
                <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">Conf.</th>
                <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Review Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E6EC]">
              {filteredRows.map((row) => {
                const bilHint = translateBilToGsc(
                  `${row.rmadsSection} ${row.legacySummary} ${row.legacyRating}`
                );
                return (
                  <tr key={row.id} className="hover:bg-[#f3f2f1]/60">
                    <td className="py-3 px-6 font-mono text-xs font-semibold text-[#1d70b8] whitespace-nowrap align-top">
                      <div>{row.rmadsRef}</div>
                      <div className="font-sans font-normal text-[11px] text-[#64748B] mt-0.5">
                        {row.legacyRating}
                      </div>
                    </td>
                    <td className="py-3 px-4 align-top">
                      <div className="font-medium text-[#0b0c0c]">{row.rmadsSection}</div>
                      <div className="text-xs text-[#475569] mt-0.5 leading-relaxed">
                        {row.legacySummary}
                      </div>
                      <div className="text-[11px] text-[#64748B] mt-1">
                        {bilHint ? (
                          <span className="font-mono text-[#1d70b8] font-medium mr-2">
                            {bilHint} ·
                          </span>
                        ) : null}
                        {row.notes}
                      </div>
                    </td>
                    <td className="py-3 px-3 align-top whitespace-nowrap">
                      <select
                        value={row.caatPrincipleId}
                        disabled={!canApprove}
                        aria-label={`Target principle for ${row.rmadsRef}`}
                        onChange={(e) =>
                          onUpdateRow(row.id, { caatPrincipleId: e.target.value })
                        }
                        className="px-2 py-1 text-xs border border-[#CBD3DE] bg-white disabled:bg-[#f3f2f1]"
                      >
                        {PRINCIPLE_TEMPLATES.map((p) => (
                          <option key={p.id} value={p.id}>
                            P{p.number} · {p.shortLabel}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-3 text-center align-top whitespace-nowrap tabular-nums">
                      <select
                        value={row.suggestedLevel}
                        disabled={!canApprove}
                        aria-label={`Suggested level for ${row.rmadsRef}`}
                        onChange={(e) =>
                          onUpdateRow(row.id, { suggestedLevel: Number(e.target.value) })
                        }
                        className="px-2 py-1 text-xs font-mono border border-[#CBD3DE] bg-white disabled:bg-[#f3f2f1]"
                      >
                        {[1, 2, 3, 4, 5].map((lvl) => (
                          <option key={lvl} value={lvl}>
                            Level {lvl}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-xs tabular-nums align-top whitespace-nowrap">
                      <span
                        className={
                          row.confidence >= 85
                            ? 'text-[#00703c] font-semibold'
                            : row.confidence >= 70
                              ? 'text-[#B45309] font-medium'
                              : 'text-[#d4351c] font-semibold'
                        }
                      >
                        {row.confidence}%
                      </span>
                    </td>
                    <td className="py-3 px-4 align-top whitespace-nowrap">
                      <select
                        value={row.status}
                        disabled={!canApprove}
                        aria-label={`Review status for ${row.rmadsRef}`}
                        onChange={(e) =>
                          onUpdateRow(row.id, { status: e.target.value as MappingStatus })
                        }
                        className={`px-2 py-1 text-xs border border-[#CBD3DE] bg-white disabled:bg-[#f3f2f1] ${getStatusTextStyle(
                          row.status
                        )}`}
                      >
                        <option value="Approved" className="text-[#0b0c0c]">Approved</option>
                        <option value="Review Needed" className="text-[#0b0c0c]">Review Needed</option>
                        <option value="Unmapped" className="text-[#0b0c0c]">Unmapped</option>
                      </select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
