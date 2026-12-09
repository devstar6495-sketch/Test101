/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { X } from 'lucide-react';
import { auth, googleProvider, testFirestoreConnection } from './lib/firebase';
import {
  ensureUserProfile,
  loadCloudWorkspaces,
  persistAiAdvisory,
  persistAuditLog,
  persistControlDetails,
  persistControlLevel,
  persistControlStatus,
  persistExceptionDecision,
  persistNewControls,
  persistNewException,
  persistNewRmadsMappings,
  persistNewVulnerabilities,
  persistRmadsMappingUpdate,
  persistStatementOfAssurance,
  persistVulnerabilityStatus,
  seedWorkspaceToCloud,
} from './lib/firestoreStore';
import {
  INITIAL_RBAC_MATRIX,
  INITIAL_RMADS_MAPPINGS,
  INITIAL_WORKSPACES,
  ROLE_META,
  TODAY_ISO,
} from './data/caatSeed';
import { buildCompleteProposalMarkdown } from './data/architectureDocs';
import {
  isValidCapabilityTlb,
  materializeCapabilityWorkspace,
  SYNTHETIC_CAPABILITIES_BY_ID,
  TOTAL_SYNTHETIC_CAPABILITIES,
} from './data/syntheticCapabilitiesDb';
import {
  AiAdvisoryRecord,
  AuditLogEntry,
  CapabilityTlb,
  CapabilityWorkspace,
  ControlStatus,
  PermissionLevel,
  PortalTab,
  RbacCapabilityRow,
  RiskException,
  RmadsMappingRow,
  SoaSnapshot,
  StakeholderRole,
  SyntheticCapabilityRecord,
  VulnerabilityFinding,
  VulnerabilityStatus,
} from './types/caat';
import { computeOverallMaturity } from './utils/maturityCalc';
import {
  applyMigratedRowsToPrinciples,
  computeSha256Hex,
} from './utils/rmadsMapper';
import { downloadTextFile } from './utils/exportFile';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  GovUkBreadcrumbItem,
  GovUkBreadcrumbs,
  GovUkFooter,
  GovUkHeader,
} from './components/GovUkChrome';
import { StartPageView } from './components/StartPageView';
import { DashboardBlueprintView } from './components/DashboardBlueprintView';
import { VulnerabilitiesView } from './components/VulnerabilitiesView';
import { ExceptionsSoaView } from './components/ExceptionsSoaView';
import { RmadsMigrationView } from './components/RmadsMigrationView';
import { GovernanceAuditView } from './components/GovernanceAuditView';
import { ArchitectureProposalView } from './components/ArchitectureProposalView';
import { RecordAiAdvisoryInput } from './components/SoaEndorsementModal';

const TAB_LABELS: Record<PortalTab, string> = {
  start: 'Start page',
  dashboard: 'Overview dashboard',
  vulnerabilities: 'Vulnerabilities and feeds',
  exceptions: 'Exceptions and SoA',
  migration: 'RMADS migration',
  governance: 'RBAC and audit trail',
  architecture: 'Strategy and architecture',
};

function PortalShell() {
  const initialRoute = useMemo(() => {
    if (typeof window === 'undefined') {
      return { tab: 'start' as PortalTab, tlb: null as CapabilityTlb | null };
    }
    const params = new URLSearchParams(window.location.search);
    const tlbParam = params.get('tlb');
    if (tlbParam && isValidCapabilityTlb(tlbParam)) {
      return { tab: 'dashboard' as PortalTab, tlb: tlbParam };
    }
    if (params.get('autostart') === '1' || params.get('view') === 'dashboard') {
      return { tab: 'dashboard' as PortalTab, tlb: null as CapabilityTlb | null };
    }
    return { tab: 'start' as PortalTab, tlb: null as CapabilityTlb | null };
  }, []);

  const [activeTab, setActiveTab] = useState<PortalTab>(initialRoute.tab);

  // Local workspaces keyed by capability id (seed immediately; cloud overlays after auth)
  const [workspaces, setWorkspaces] = useState<Record<string, CapabilityWorkspace>>(() => {
    const map: Record<string, CapabilityWorkspace> = {};
    for (const w of INITIAL_WORKSPACES) {
      map[w.meta.id] = w;
    }
    return map;
  });
  const [activeCapId, setActiveCapId] = useState<string>(INITIAL_WORKSPACES[0].meta.id);
  const [dashboardScope, setDashboardScope] = useState<'portfolio' | 'tlb' | 'capability'>(
    initialRoute.tlb ? 'tlb' : 'portfolio'
  );
  const [activeTlb, setActiveTlb] = useState<CapabilityTlb>(initialRoute.tlb ?? 'Royal Navy');
  const [returnToTlb, setReturnToTlb] = useState<CapabilityTlb | null>(null);
  const [activeRole, setActiveRole] = useState<StakeholderRole>('assurance');
  const [rbacMatrix, setRbacMatrix] = useState<RbacCapabilityRow[]>(INITIAL_RBAC_MATRIX);

  // Keep ?tlb= query parameter synchronized without reloading (iframe-safe)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      if (activeTab === 'dashboard' && dashboardScope === 'tlb') {
        url.searchParams.set('tlb', activeTlb);
      } else {
        url.searchParams.delete('tlb');
      }
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // Ignore history API restrictions in sandboxed environments
    }
  }, [activeTab, dashboardScope, activeTlb]);

  const handleOpenTlbDetail = (tlb: CapabilityTlb) => {
    setActiveTlb(tlb);
    setReturnToTlb(null);
    setDashboardScope('tlb');
    setActiveTab('dashboard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleChangeViewScope = (scope: 'portfolio' | 'tlb' | 'capability') => {
    setDashboardScope(scope);
    if (scope === 'portfolio') {
      setReturnToTlb(null);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleInspectCapability = (cap: SyntheticCapabilityRecord) => {
    setWorkspaces((prev) => {
      if (prev[cap.id]) return prev;
      return {
        ...prev,
        [cap.id]: materializeCapabilityWorkspace(cap),
      };
    });
    setReturnToTlb(dashboardScope === 'tlb' ? activeTlb : null);
    setActiveCapId(cap.id);
    setDashboardScope('capability');
    setActiveTab('dashboard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Firebase auth & explicit cloud sync state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncedIds, setCloudSyncedIds] = useState<Set<string>>(new Set());
  const [syncBusy, setSyncBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
  };

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);

  // Verify Firestore reachability once on startup & observe auth state
  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          await ensureUserProfile(nextUser);
          const loaded = await loadCloudWorkspaces(nextUser.uid, INITIAL_WORKSPACES);
          const loadedKeys = Object.keys(loaded);
          if (loadedKeys.length > 0) {
            setWorkspaces((prev) => ({ ...loaded, ...prev }));
            setCloudSyncedIds(new Set(loadedKeys));
            setActiveCapId(loadedKeys[0]);
            showToast(`Loaded ${loadedKeys.length} saved cloud capability workspace${loadedKeys.length === 1 ? '' : 's'}.`);
          }
        } catch (err) {
          console.error('Cloud load error:', err);
          showToast('Signed in, but could not load saved cloud records.');
        }
      } else {
        setCloudSyncedIds(new Set());
      }
    });
    return () => unsub();
  }, []);

  const currentWorkspace = workspaces[activeCapId] ?? Object.values(workspaces)[0];
  const isCurrentCloudSynced = Boolean(user && cloudSyncedIds.has(currentWorkspace.meta.id));

  const allCapabilities = useMemo(
    () => Object.values(workspaces).map((w) => w.meta),
    [workspaces]
  );

  const actorDisplayName = user?.displayName || ROLE_META[activeRole].defaultActor;

  const makeAuditEntry = (
    action: string,
    outcome: 'Allowed' | 'Denied',
    entityType: string,
    entityRef: string,
    summary: string,
    beforeState: string,
    afterState: string
  ): AuditLogEntry => ({
    id: `al-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    timestamp: new Date().toISOString(),
    actorName: actorDisplayName,
    actorRole: activeRole,
    action,
    outcome,
    entityType,
    entityRef,
    summary,
    beforeState,
    afterState,
  });

  const appendAudit = (capId: string, entry: AuditLogEntry) => {
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          auditLogs: [entry, ...target.auditLogs],
        },
      };
    });
    if (user && cloudSyncedIds.has(capId)) {
      void persistAuditLog(user.uid, capId, entry).catch((e) => console.error(e));
    }
  };

  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled.';
      if (!msg.includes('popup-closed-by-user')) {
        showToast('Google sign-in could not be completed.');
      }
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    showToast('Signed out. Returned to local demonstration workspace.');
  };

  // Explicit user-triggered cloud sync (never auto-seed on mount!)
  const handleSyncWorkspaceToCloud = async () => {
    if (!user || syncBusy) return;
    setSyncBusy(true);
    try {
      const savedCapId = await seedWorkspaceToCloud(user, currentWorkspace);
      const updatedWs: CapabilityWorkspace = {
        ...currentWorkspace,
        meta: { ...currentWorkspace.meta, id: savedCapId },
      };
      setWorkspaces((prev) => ({
        ...prev,
        [savedCapId]: updatedWs,
      }));
      setCloudSyncedIds((prev) => new Set(prev).add(savedCapId));
      setActiveCapId(savedCapId);
      showToast(`Saved "${currentWorkspace.meta.name}" to your cloud workspace.`);
    } catch (err) {
      console.error('Seed cloud error:', err);
      showToast('Failed to save workspace to cloud. Verify email verification status.');
    } finally {
      setSyncBusy(false);
    }
  };

  // --- Mutations ---
  const handleUpdateControlLevel = (principleId: string, controlId: string, nextLevel: number) => {
    const capId = currentWorkspace.meta.id;
    const ctrl = currentWorkspace.principles
      .find((p) => p.id === principleId)
      ?.controls.find((c) => c.id === controlId);
    if (!ctrl || ctrl.currentLevel === nextLevel) return;

    const prevLevel = ctrl.currentLevel;
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          principles: target.principles.map((p) =>
            p.id !== principleId
              ? p
              : {
                  ...p,
                  controls: p.controls.map((c) =>
                    c.id !== controlId
                      ? c
                      : { ...c, currentLevel: nextLevel, evidenceAgeDays: 0, lastUpdated: TODAY_ISO }
                  ),
                }
          ),
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistControlLevel(capId, controlId, nextLevel, TODAY_ISO).catch((e) =>
        console.error(e)
      );
    }
    appendAudit(
      capId,
      makeAuditEntry(
        'UPDATE_CONTROL_LEVEL',
        'Allowed',
        'ControlAssessment',
        ctrl.code,
        `Updated maturity score for ${ctrl.code} from Level ${prevLevel} to Level ${nextLevel}.`,
        `Level ${prevLevel}`,
        `Level ${nextLevel}`
      )
    );
  };

  const handleUpdateControlStatus = (
    principleId: string,
    controlId: string,
    nextStatus: ControlStatus
  ) => {
    const capId = currentWorkspace.meta.id;
    const ctrl = currentWorkspace.principles
      .find((p) => p.id === principleId)
      ?.controls.find((c) => c.id === controlId);
    if (!ctrl || ctrl.status === nextStatus) return;

    const prevStatus = ctrl.status;
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          principles: target.principles.map((p) =>
            p.id !== principleId
              ? p
              : {
                  ...p,
                  controls: p.controls.map((c) =>
                    c.id !== controlId ? c : { ...c, status: nextStatus, lastUpdated: TODAY_ISO }
                  ),
                }
          ),
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistControlStatus(capId, controlId, nextStatus, TODAY_ISO).catch((e) =>
        console.error(e)
      );
    }
    appendAudit(
      capId,
      makeAuditEntry(
        'UPDATE_CONTROL_STATUS',
        'Allowed',
        'ControlAssessment',
        ctrl.code,
        `Transitioned compliance status for ${ctrl.code}.`,
        prevStatus,
        nextStatus
      )
    );
  };

  const handleUpdateControlDetails = (
    principleId: string,
    controlId: string,
    rationale: string,
    sourceArtifact: string
  ) => {
    const capId = currentWorkspace.meta.id;
    const ctrl = currentWorkspace.principles
      .find((p) => p.id === principleId)
      ?.controls.find((c) => c.id === controlId);
    if (!ctrl) return;

    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          principles: target.principles.map((p) =>
            p.id !== principleId
              ? p
              : {
                  ...p,
                  controls: p.controls.map((c) =>
                    c.id !== controlId
                      ? c
                      : {
                          ...c,
                          rationale,
                          sourceArtifact,
                          evidenceAgeDays: 0,
                          lastUpdated: TODAY_ISO,
                        }
                  ),
                }
          ),
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistControlDetails(capId, controlId, rationale, sourceArtifact, TODAY_ISO).catch(
        (e) => console.error(e)
      );
    }
    appendAudit(
      capId,
      makeAuditEntry(
        'REFRESH_EVIDENCE',
        'Allowed',
        'ControlAssessment',
        ctrl.code,
        `Updated scoring rationale & evidence artifact for ${ctrl.code}.`,
        ctrl.sourceArtifact,
        sourceArtifact
      )
    );
    showToast(`Saved evidence and refreshed freshness timer for ${ctrl.code}.`);
  };

  const handleEndorseSoa = async (payload: {
    signerName: string;
    signerTitle: string;
    residualRiskNotes: string;
    reviewCycleDays: number;
    quarter: string;
  }) => {
    const capId = currentWorkspace.meta.id;
    const summary = computeOverallMaturity(currentWorkspace.principles);
    const canonical = JSON.stringify({
      capabilityId: capId,
      quarter: payload.quarter,
      overallScore: summary.overallScore,
      targetScore: summary.targetScore,
      compliancePercent: summary.compliancePercent,
      overdueCount: summary.overdueControls,
      signerName: payload.signerName,
      endorsedAt: TODAY_ISO,
      residualRiskNotes: payload.residualRiskNotes,
    });
    const hashDigest = await computeSha256Hex(canonical);

    const newSoa: SoaSnapshot = {
      id: `soa-${Date.now()}`,
      quarter: payload.quarter,
      overallScore: summary.overallScore,
      targetScore: summary.targetScore,
      compliancePercent: summary.compliancePercent,
      overdueCount: summary.overdueControls,
      signerName: payload.signerName,
      signerTitle: payload.signerTitle,
      endorsedAt: TODAY_ISO,
      residualRiskNotes: payload.residualRiskNotes,
      reviewCycleDays: payload.reviewCycleDays,
      hashDigest,
      locked: true,
    };

    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          statements: [newSoa, ...target.statements],
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      await persistStatementOfAssurance(user.uid, capId, newSoa);
    }

    appendAudit(
      capId,
      makeAuditEntry(
        'ENDORSE_SOA',
        'Allowed',
        'StatementOfAssurance',
        payload.quarter,
        `Endorsed and locked living Statement of Assurance (${payload.quarter}) with SHA-256 digest.`,
        'Draft',
        `Locked (${hashDigest.slice(0, 8)}...${hashDigest.slice(-4)})`
      )
    );
    showToast(`Locked Statement of Assurance for ${payload.quarter} (SHA-256 verified).`);
  };

  const handleUpdateFindingStatus = (
    findingId: string,
    status: VulnerabilityStatus,
    assignee: string
  ) => {
    const capId = currentWorkspace.meta.id;
    const found = currentWorkspace.findings.find((f) => f.id === findingId);
    if (!found || found.status === status) return;
    const prevStatus = found.status;

    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          findings: target.findings.map((f) =>
            f.id === findingId ? { ...f, status, assignee } : f
          ),
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistVulnerabilityStatus(capId, findingId, status, assignee).catch((e) =>
        console.error(e)
      );
    }
    appendAudit(
      capId,
      makeAuditEntry(
        'TRIAGE_VULNERABILITY',
        'Allowed',
        'VulnerabilityFinding',
        found.refCode,
        `Updated finding ${found.refCode} remediation status.`,
        prevStatus,
        status
      )
    );
  };

  const handleIngestFindings = (newFindings: VulnerabilityFinding[], formatLabel: string) => {
    const capId = currentWorkspace.meta.id;
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          findings: [...newFindings, ...target.findings],
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistNewVulnerabilities(user.uid, capId, newFindings).catch((e) =>
        console.error(e)
      );
    }
    appendAudit(
      capId,
      makeAuditEntry(
        'INGEST_VULNERABILITY_FEED',
        'Allowed',
        'VulnerabilityFinding',
        formatLabel,
        `Ingested ${newFindings.length} finding${newFindings.length === 1 ? '' : 's'} from ${formatLabel}.`,
        `${currentWorkspace.findings.length} total`,
        `${currentWorkspace.findings.length + newFindings.length} total`
      )
    );
  };

  const handleCreateException = (payload: {
    controlCode: string;
    title: string;
    rationale: string;
    compensatingControls: string;
    expiresAt: string;
  }) => {
    const capId = currentWorkspace.meta.id;
    const nextNum = currentWorkspace.exceptions.length + 15;
    const newExc: RiskException = {
      id: `ex-${Date.now()}`,
      code: `EX-2026-${String(nextNum).padStart(2, '0')}`,
      controlCode: payload.controlCode,
      title: payload.title,
      rationale: payload.rationale,
      compensatingControls: payload.compensatingControls,
      requestedBy: actorDisplayName,
      status: 'Pending',
      approvedBySro: '',
      expiresAt: payload.expiresAt,
      createdAt: TODAY_ISO,
    };

    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          exceptions: [newExc, ...target.exceptions],
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistNewException(user.uid, capId, newExc).catch((e) => console.error(e));
    }
    appendAudit(
      capId,
      makeAuditEntry(
        'CREATE_EXCEPTION',
        'Allowed',
        'RiskException',
        newExc.code,
        `Submitted time-bound waiver for ${newExc.controlCode}: ${newExc.title}`,
        'None',
        `Pending (expires ${newExc.expiresAt})`
      )
    );
  };

  const handleDecideException = (exceptionId: string, decision: 'Approved' | 'Rejected') => {
    const capId = currentWorkspace.meta.id;
    const targetExc = currentWorkspace.exceptions.find((e) => e.id === exceptionId);
    if (!targetExc || targetExc.status !== 'Pending') return;

    const approver = user?.displayName || currentWorkspace.meta.sroName;
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          exceptions: target.exceptions.map((e) =>
            e.id === exceptionId ? { ...e, status: decision, approvedBySro: approver } : e
          ),
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistExceptionDecision(capId, exceptionId, decision, approver).catch((e) =>
        console.error(e)
      );
    }
    appendAudit(
      capId,
      makeAuditEntry(
        decision === 'Approved' ? 'APPROVE_EXCEPTION' : 'REJECT_EXCEPTION',
        'Allowed',
        'RiskException',
        targetExc.code,
        `SRO ${decision.toLowerCase()} exception ${targetExc.code} and locked terminal state.`,
        'Pending',
        `${decision} (${approver})`
      )
    );
  };

  const handleUpdateRmadsRow = (id: string, patch: Partial<RmadsMappingRow>) => {
    const capId = currentWorkspace.meta.id;
    let updatedRow: RmadsMappingRow | null = null;
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          rmadsMappings: target.rmadsMappings.map((r) => {
            if (r.id !== id) return r;
            updatedRow = { ...r, ...patch };
            return updatedRow;
          }),
        },
      };
    });
    if (updatedRow && user && cloudSyncedIds.has(capId)) {
      void persistRmadsMappingUpdate(capId, updatedRow).catch((e) => console.error(e));
    }
  };

  const handleBulkApproveRmads = () => {
    const capId = currentWorkspace.meta.id;
    const changed: RmadsMappingRow[] = [];
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          rmadsMappings: target.rmadsMappings.map((r) => {
            if (r.confidence >= 70 && r.status !== 'Approved') {
              const next = { ...r, status: 'Approved' as const };
              changed.push(next);
              return next;
            }
            return r;
          }),
        },
      };
    });
    if (user && cloudSyncedIds.has(capId)) {
      for (const row of changed) {
        void persistRmadsMappingUpdate(capId, row).catch((e) => console.error(e));
      }
    }
  };

  const handleAddImportedRmads = (newRows: RmadsMappingRow[], sourceMode: string) => {
    const capId = currentWorkspace.meta.id;
    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          rmadsMappings: [...newRows, ...target.rmadsMappings],
        },
      };
    });
    if (user && cloudSyncedIds.has(capId)) {
      void persistNewRmadsMappings(user.uid, capId, newRows).catch((e) => console.error(e));
    }
    appendAudit(
      capId,
      makeAuditEntry(
        'STAGE_RMADS_IMPORT',
        'Allowed',
        'RmadsMapping',
        sourceMode,
        `Staged ${newRows.length} legacy RMADS record${newRows.length === 1 ? '' : 's'} via ${sourceMode} parser.`,
        `${currentWorkspace.rmadsMappings.length} rows`,
        `${currentWorkspace.rmadsMappings.length + newRows.length} rows`
      )
    );
  };

  const handleApplyRmadsToDashboard = (): number => {
    const capId = currentWorkspace.meta.id;
    const { updated, addedControls, addedCount } = applyMigratedRowsToPrinciples(
      currentWorkspace.principles,
      currentWorkspace.rmadsMappings
    );
    if (addedCount > 0) {
      setWorkspaces((prev) => {
        const target = prev[capId];
        if (!target) return prev;
        return {
          ...prev,
          [capId]: {
            ...target,
            principles: updated,
          },
        };
      });
      if (user && cloudSyncedIds.has(capId)) {
        void persistNewControls(user.uid, capId, addedControls).catch((e) => console.error(e));
      }
      appendAudit(
        capId,
        makeAuditEntry(
          'PROMOTE_RMADS_MIGRATION',
          'Allowed',
          'ControlAssessment',
          `+${addedCount} controls`,
          `Promoted ${addedCount} approved legacy RMADS mapping${addedCount === 1 ? '' : 's'} into live Secure by Design controls.`,
          'Staging Queue',
          `${addedCount} Active Controls`
        )
      );
    }
    return addedCount;
  };

  const handleRecordDeniedAction = (
    action: string,
    entityType: string,
    entityRef: string,
    summary: string
  ) => {
    appendAudit(
      currentWorkspace.meta.id,
      makeAuditEntry(
        action,
        'Denied',
        entityType,
        entityRef,
        summary,
        `role: ${activeRole}`,
        'HTTP 403 / Guardrail Blocked'
      )
    );
  };

  const handleRecordAiAdvisory = (input: RecordAiAdvisoryInput) => {
    const capId = currentWorkspace.meta.id;
    const nowIso = new Date().toISOString();
    const record: AiAdvisoryRecord = {
      id: `adv-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      capabilityId: capId,
      advisoryType: input.advisoryType,
      targetRef: input.targetRef,
      actorName: actorDisplayName,
      actorRole: activeRole,
      modelId: input.modelId,
      region: input.region,
      summary: input.summary,
      payloadJson: JSON.stringify(input.payload ?? {}).slice(0, 7900),
      createdAt: nowIso,
    };

    setWorkspaces((prev) => {
      const target = prev[capId];
      if (!target) return prev;
      return {
        ...prev,
        [capId]: {
          ...target,
          aiAdvisories: [record, ...(target.aiAdvisories ?? [])],
        },
      };
    });

    if (user && cloudSyncedIds.has(capId)) {
      void persistAiAdvisory(user.uid, capId, record).catch((e) => console.error(e));
    }

    appendAudit(
      capId,
      makeAuditEntry(
        `AI_${input.advisoryType.toUpperCase()}`,
        'Allowed',
        'AiAdvisoryRecord',
        input.targetRef,
        `[AI-Assisted · ${input.modelId} · ${input.region}] ${input.summary}`,
        'Human Request',
        'Advisory Staged (Human Gate Active)'
      )
    );
  };

  const handleExportExecutiveBrief = () => {
    const summary = computeOverallMaturity(currentWorkspace.principles);
    const openCH = currentWorkspace.findings.filter(
      (f) =>
        (f.severity === 'Critical' || f.severity === 'High') &&
        (f.status === 'Open' || f.status === 'In Progress')
    ).length;

    const md = `# Executive Assurance Brief — ${currentWorkspace.meta.name}

- **Generated:** ${TODAY_ISO}
- **Classification:** ${currentWorkspace.meta.classification}
- **TLB / Command:** ${currentWorkspace.meta.tlb}
- **Lifecycle Stage:** ${currentWorkspace.meta.lifecycleStage}
- **SRO:** ${currentWorkspace.meta.sroName} | **System Owner:** ${currentWorkspace.meta.systemOwnerName}
- **Legacy RMADS Replaced:** ${currentWorkspace.meta.legacyRmadsId}

## Summary Metrics
- **Overall Maturity Score:** ${summary.overallScore.toFixed(2)} / ${summary.targetScore.toFixed(2)} (QoQ Δ ${summary.quarterDelta >= 0 ? '+' : ''}${summary.quarterDelta.toFixed(2)})
- **Real-Time Control Compliance:** ${summary.compliancePercent}% (${summary.compliantControls}/${summary.totalControls} compliant; ${summary.overdueControls} overdue)
- **Open Critical & High Vulnerabilities:** ${openCH}
- **Living SoA Readiness:** ${summary.readinessState}
- **Locked SoA Snapshots:** ${currentWorkspace.statements.length}

---

${buildCompleteProposalMarkdown()}
`;
    downloadTextFile(
      `${currentWorkspace.meta.id}-executive-brief-${TODAY_ISO}.md`,
      md,
      'text/markdown;charset=utf-8'
    );
    showToast('Exported complete Executive Brief & Architecture Proposal (.md).');
  };

  const activeNavLabel = TAB_LABELS[activeTab] ?? 'Overview dashboard';
  const controlCodes = useMemo(
    () => currentWorkspace.principles.flatMap((p) => p.controls.map((c) => c.code)),
    [currentWorkspace.principles]
  );
  const currentCapabilityTlb = useMemo<CapabilityTlb | null>(() => {
    const rec = SYNTHETIC_CAPABILITIES_BY_ID[currentWorkspace.meta.id];
    if (rec) return rec.tlb;
    const prefix = currentWorkspace.meta.tlb.split('·')[0]?.trim() ?? '';
    return isValidCapabilityTlb(prefix) ? prefix : null;
  }, [currentWorkspace.meta.id, currentWorkspace.meta.tlb]);

  const handleSelectNavTab = (tab: PortalTab) => {
    if (tab === 'dashboard') {
      handleChangeViewScope('portfolio');
    }
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleGoHome = () => {
    setReturnToTlb(null);
    setDashboardScope('portfolio');
    setActiveTab('start');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const breadcrumbItems = useMemo<GovUkBreadcrumbItem[]>(() => {
    if (activeTab === 'start') {
      return [
        { label: 'Home', onClick: handleGoHome },
        { label: 'Defence and armed forces', onClick: () => handleSelectNavTab('dashboard') },
        { label: 'Secure by Design', onClick: () => handleSelectNavTab('architecture') },
        { label: 'MOD cyber assurance (CAAT)' },
      ];
    }
    if (activeTab === 'dashboard' && dashboardScope === 'portfolio') {
      return [
        { label: 'Home', onClick: handleGoHome },
        {
          label: `Overview dashboard (${TOTAL_SYNTHETIC_CAPABILITIES.toLocaleString()} capabilities)`,
        },
      ];
    }
    if (activeTab === 'dashboard' && dashboardScope === 'tlb') {
      return [
        { label: 'Home', onClick: handleGoHome },
        {
          label: 'Overview dashboard',
          onClick: () => handleChangeViewScope('portfolio'),
        },
        { label: activeTlb },
      ];
    }
    if (activeTab === 'dashboard' && dashboardScope === 'capability') {
      const items: GovUkBreadcrumbItem[] = [
        { label: 'Home', onClick: handleGoHome },
        {
          label: 'Overview dashboard',
          onClick: () => handleChangeViewScope('portfolio'),
        },
      ];
      if (currentCapabilityTlb) {
        items.push({
          label: currentCapabilityTlb,
          onClick: () => handleOpenTlbDetail(currentCapabilityTlb),
        });
      }
      items.push({ label: currentWorkspace.meta.name });
      return items;
    }
    return [
      { label: 'Home', onClick: handleGoHome },
      {
        label: currentWorkspace.meta.name,
        onClick: () => {
          setActiveTab('dashboard');
          setDashboardScope('capability');
        },
      },
      { label: activeNavLabel },
    ];
  }, [activeTab, dashboardScope, activeTlb, currentCapabilityTlb, currentWorkspace.meta.name, activeNavLabel]);

  return (
    <div className="min-h-screen bg-white text-[#0b0c0c] flex flex-col">
      <GovUkHeader
        activeTab={activeTab}
        onSelectTab={handleSelectNavTab}
        onGoHome={handleGoHome}
        user={user}
        authReady={authReady}
        isCurrentCloudSynced={isCurrentCloudSynced}
        syncBusy={syncBusy}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
        onSyncWorkspace={handleSyncWorkspaceToCloud}
        onExportBrief={handleExportExecutiveBrief}
        activeRole={activeRole}
      />

      <GovUkBreadcrumbs items={breadcrumbItems} />

      {/* Main Content Canvas (pure white GOV.UK container) */}
      <main
        id="main-content"
        className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 pt-4 pb-8"
      >
        {toast && (
          <div
            role="status"
            className="mb-5 bg-[#f4f8fb] border-2 border-[#1d70b8] text-[#0b0c0c] px-4 py-3 text-[14px] flex items-center justify-between gap-3 no-print"
          >
            <div>
              <strong className="font-bold mr-2">Notification:</strong>
              <span>{toast}</span>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss message"
              className="text-[#0b0c0c] hover:text-[#1d70b8] p-0.5 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {activeTab === 'start' && (
          <StartPageView
            activeRole={activeRole}
            onChangeRole={setActiveRole}
            onStartDashboard={() => handleSelectNavTab('dashboard')}
            onOpenTlbDetail={handleOpenTlbDetail}
            onNavigateTab={handleSelectNavTab}
            onExportBrief={handleExportExecutiveBrief}
            user={user}
            authReady={authReady}
            isCurrentCloudSynced={isCurrentCloudSynced}
            syncBusy={syncBusy}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onSyncWorkspace={handleSyncWorkspaceToCloud}
          />
        )}

        {activeTab === 'dashboard' && (
          <DashboardBlueprintView
            workspace={currentWorkspace}
            allCapabilities={allCapabilities}
            activeCapabilityId={currentWorkspace.meta.id}
            onSelectCapability={setActiveCapId}
            activeRole={activeRole}
            onChangeRole={setActiveRole}
            onUpdateControlLevel={handleUpdateControlLevel}
            onUpdateControlStatus={handleUpdateControlStatus}
            onUpdateControlDetails={handleUpdateControlDetails}
            onEndorseSoa={handleEndorseSoa}
            onRecordDeniedAction={handleRecordDeniedAction}
            onRecordAiAdvisory={handleRecordAiAdvisory}
            onNavigateTab={handleSelectNavTab}
            viewScope={dashboardScope}
            onChangeViewScope={handleChangeViewScope}
            activeTlb={activeTlb}
            onOpenTlbDetail={handleOpenTlbDetail}
            returnToTlb={returnToTlb}
            onInspectCapability={handleInspectCapability}
          />
        )}

        {activeTab === 'vulnerabilities' && (
          <VulnerabilitiesView
            capabilityName={currentWorkspace.meta.name}
            findings={currentWorkspace.findings}
            aiAdvisories={currentWorkspace.aiAdvisories ?? []}
            activeRole={activeRole}
            onUpdateFindingStatus={handleUpdateFindingStatus}
            onIngestFindings={handleIngestFindings}
            onRecordDeniedAction={handleRecordDeniedAction}
            onRecordAiAdvisory={handleRecordAiAdvisory}
          />
        )}

        {activeTab === 'exceptions' && (
          <ExceptionsSoaView
            workspace={currentWorkspace}
            controlCodes={controlCodes}
            activeRole={activeRole}
            onCreateException={handleCreateException}
            onDecideException={handleDecideException}
            onEndorseSoa={handleEndorseSoa}
            onRecordDeniedAction={handleRecordDeniedAction}
            onRecordAiAdvisory={handleRecordAiAdvisory}
          />
        )}

        {activeTab === 'migration' && (
          <RmadsMigrationView
            capabilityName={currentWorkspace.meta.name}
            rows={currentWorkspace.rmadsMappings}
            activeRole={activeRole}
            onUpdateRow={handleUpdateRmadsRow}
            onBulkApproveHighConfidence={handleBulkApproveRmads}
            onAddImportedRows={handleAddImportedRmads}
            onResetRows={() =>
              setWorkspaces((prev) => ({
                ...prev,
                [currentWorkspace.meta.id]: {
                  ...currentWorkspace,
                  rmadsMappings: INITIAL_RMADS_MAPPINGS,
                },
              }))
            }
            onApplyToDashboard={handleApplyRmadsToDashboard}
            onRecordDeniedAction={handleRecordDeniedAction}
            onRecordAiAdvisory={handleRecordAiAdvisory}
            onOpenStrategyDocs={() => handleSelectNavTab('architecture')}
          />
        )}

        {activeTab === 'governance' && (
          <GovernanceAuditView
            capabilityName={currentWorkspace.meta.name}
            activeRole={activeRole}
            onChangeRole={setActiveRole}
            matrix={rbacMatrix}
            onUpdatePermission={(rowId, role, next: PermissionLevel) =>
              setRbacMatrix((prev) =>
                prev.map((row) =>
                  row.id !== rowId
                    ? row
                    : { ...row, permissions: { ...row.permissions, [role]: next } }
                )
              )
            }
            onResetMatrix={() => setRbacMatrix(INITIAL_RBAC_MATRIX)}
            auditLogs={currentWorkspace.auditLogs}
            onRecordDeniedAction={handleRecordDeniedAction}
          />
        )}

        {activeTab === 'architecture' && <ArchitectureProposalView />}
      </main>

      <GovUkFooter
        onSelectTab={handleSelectNavTab}
        onOpenTlbDetail={handleOpenTlbDetail}
        onExportBrief={handleExportExecutiveBrief}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PortalShell />
    </ErrorBoundary>
  );
}
