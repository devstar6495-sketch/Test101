import { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AiAdvisoryRecord,
  AiAdvisoryType,
  AssuranceControl,
  AuditLogEntry,
  CapabilityWorkspace,
  ControlStatus,
  ExceptionStatus,
  MaturityPrinciple,
  RiskException,
  RmadsMappingRow,
  SoaSnapshot,
  VulnerabilityFinding,
  VulnerabilityStatus,
} from '../types/caat';
import { PRINCIPLE_TEMPLATES } from '../data/caatSeed';
import { db, handleFirestoreError, OperationType } from './firebase';

function clip(value: string, maxLen: number): string {
  const trimmed = (value ?? '').trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 96);
  return cleaned.length > 0 ? cleaned : `id-${Date.now()}`;
}

function timestampToIso(val: unknown, fallback: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.length > 0) {
    return val;
  }
  return fallback;
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  try {
    const ref = doc(db, 'users', user.uid);
    const snap = await getDoc(ref);
    const displayName = clip(user.displayName || user.email?.split('@')[0] || 'Defence User', 120);
    const email = clip(user.email || 'user@example.invalid', 200);

    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        role: 'system_owner',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.displayName !== displayName) {
      await updateDoc(ref, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function seedWorkspaceToCloud(
  user: User,
  workspace: CapabilityWorkspace
): Promise<string> {
  const uid = user.uid;
  const capId = sanitizeDocId(`${workspace.meta.id}-${uid.slice(0, 8)}`);
  const capPath = `capabilities/${capId}`;

  try {
    // 1. Write parent capability first so subcollection security rule ownsParentCapability() passes
    await setDoc(doc(db, 'capabilities', capId), {
      ownerId: uid,
      name: clip(workspace.meta.name, 140),
      tlb: clip(workspace.meta.tlb, 80),
      classification: workspace.meta.classification,
      lifecycleStage: workspace.meta.lifecycleStage,
      targetMaturity: workspace.meta.targetMaturity,
      legacyRmadsId: clip(workspace.meta.legacyRmadsId, 80),
      sroName: clip(workspace.meta.sroName, 120),
      systemOwnerName: clip(workspace.meta.systemOwnerName, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    // 2. Batch write controls, findings, mappings, statements, audit logs (and exceptions as Pending)
    const batch = writeBatch(db);
    const allControls = workspace.principles.flatMap((p) => p.controls);
    for (const ctrl of allControls) {
      batch.set(doc(db, 'capabilities', capId, 'controls', sanitizeDocId(ctrl.id)), {
        ownerId: uid,
        capabilityId: capId,
        principleId: ctrl.principleId,
        code: clip(ctrl.code, 32),
        title: clip(ctrl.title, 240),
        currentLevel: ctrl.currentLevel,
        targetLevel: ctrl.targetLevel,
        status: ctrl.status,
        controlOwner: clip(ctrl.owner, 120),
        evidenceAgeDays: ctrl.evidenceAgeDays,
        sourceArtifact: clip(ctrl.sourceArtifact || 'Control evidence', 180),
        rationale: clip(ctrl.rationale || '', 1000),
        legacyRmadsRef: clip(ctrl.legacyRmadsRef || '', 80),
        migratedFromRmads: Boolean(ctrl.migratedFromRmads),
        supplierScoped: Boolean(ctrl.supplierScoped),
        lastUpdated: clip(ctrl.lastUpdated, 32),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const finding of workspace.findings) {
      batch.set(doc(db, 'capabilities', capId, 'vulnerabilities', sanitizeDocId(finding.id)), {
        ownerId: uid,
        capabilityId: capId,
        refCode: clip(finding.refCode, 48),
        title: clip(finding.title, 240),
        source: finding.source,
        severity: finding.severity,
        cve: clip(finding.cve || '', 48),
        status: finding.status,
        assignee: clip(finding.assignee || '', 120),
        detectedAt: clip(finding.detectedAt, 32),
        slaDueAt: clip(finding.slaDueAt, 32),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const nonPendingExceptions: RiskException[] = [];
    for (const exc of workspace.exceptions) {
      batch.set(doc(db, 'capabilities', capId, 'exceptions', sanitizeDocId(exc.id)), {
        ownerId: uid,
        capabilityId: capId,
        code: clip(exc.code, 40),
        controlCode: clip(exc.controlCode, 32),
        title: clip(exc.title, 200),
        rationale: clip(exc.rationale, 1000),
        compensatingControls: clip(exc.compensatingControls, 1000),
        requestedBy: clip(exc.requestedBy, 120),
        status: 'Pending',
        approvedBySro: '',
        expiresAt: clip(exc.expiresAt, 32),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (exc.status !== 'Pending') {
        nonPendingExceptions.push(exc);
      }
    }

    for (const soa of workspace.statements) {
      batch.set(doc(db, 'capabilities', capId, 'statements', sanitizeDocId(soa.id)), {
        ownerId: uid,
        capabilityId: capId,
        quarter: clip(soa.quarter, 24),
        overallScore: soa.overallScore,
        targetScore: soa.targetScore,
        compliancePercent: soa.compliancePercent,
        overdueCount: soa.overdueCount,
        signerName: clip(soa.signerName, 120),
        signerTitle: clip(soa.signerTitle, 120),
        endorsedAt: clip(soa.endorsedAt, 32),
        residualRiskNotes: clip(soa.residualRiskNotes, 2000),
        reviewCycleDays: soa.reviewCycleDays,
        hashDigest: clip(soa.hashDigest, 128),
        locked: true,
        createdAt: serverTimestamp(),
      });
    }

    for (const row of workspace.rmadsMappings) {
      batch.set(doc(db, 'capabilities', capId, 'rmadsMappings', sanitizeDocId(row.id)), {
        ownerId: uid,
        capabilityId: capId,
        rmadsRef: clip(row.rmadsRef, 64),
        rmadsSection: clip(row.rmadsSection, 200),
        legacySummary: clip(row.legacySummary, 1000),
        legacyRating: clip(row.legacyRating || '', 80),
        caatPrincipleId: row.caatPrincipleId,
        caatEntity: clip(row.caatEntity || 'SbD Control', 160),
        suggestedLevel: row.suggestedLevel,
        confidence: row.confidence,
        status: row.status,
        notes: clip(row.notes || '', 600),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const evt of workspace.auditLogs.slice(0, 15)) {
      batch.set(doc(db, 'capabilities', capId, 'auditLogs', sanitizeDocId(evt.id)), {
        ownerId: uid,
        capabilityId: capId,
        actorUid: uid,
        actorName: clip(evt.actorName, 120),
        actorRole: evt.actorRole,
        action: clip(evt.action, 80),
        outcome: evt.outcome,
        entityType: clip(evt.entityType, 64),
        entityRef: clip(evt.entityRef, 80),
        summary: clip(evt.summary, 500),
        beforeState: clip(evt.beforeState || '', 400),
        afterState: clip(evt.afterState || '', 400),
        createdAt: serverTimestamp(),
      });
    }

    for (const adv of (workspace.aiAdvisories ?? []).slice(0, 25)) {
      if (adv.actorRole === 'supplier') continue;
      batch.set(doc(db, 'capabilities', capId, 'aiAdvisories', sanitizeDocId(adv.id)), {
        ownerId: uid,
        capabilityId: capId,
        advisoryType: adv.advisoryType,
        targetRef: clip(adv.targetRef || 'capability', 80),
        actorName: clip(adv.actorName, 120),
        actorRole: adv.actorRole,
        modelId: clip(adv.modelId || 'gemini-3.5-flash', 64),
        region: clip(adv.region || 'europe-west2', 64),
        summary: clip(adv.summary, 600),
        payloadJson: clip(adv.payloadJson || '{}', 8000),
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();

    // 3. Transition pre-decided historical exceptions cleanly through Pending -> Approved/Rejected/Expired
    if (nonPendingExceptions.length > 0) {
      const transitionBatch = writeBatch(db);
      for (const exc of nonPendingExceptions) {
        transitionBatch.update(
          doc(db, 'capabilities', capId, 'exceptions', sanitizeDocId(exc.id)),
          {
            status: exc.status,
            approvedBySro: clip(exc.approvedBySro || workspace.meta.sroName, 120),
            updatedAt: serverTimestamp(),
          }
        );
      }
      await transitionBatch.commit();
    }

    return capId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, capPath);
  }
}

export async function loadCloudWorkspaces(
  uid: string,
  templateWorkspaces: CapabilityWorkspace[]
): Promise<Record<string, CapabilityWorkspace>> {
  const path = 'capabilities';
  try {
    const capQuery = query(
      collection(db, 'capabilities'),
      where('ownerId', '==', uid),
      limit(20)
    );
    const capSnap = await getDocs(capQuery);
    const result: Record<string, CapabilityWorkspace> = {};

    for (const capDoc of capSnap.docs) {
      const capId = capDoc.id;
      const d = capDoc.data();
      const baseTemplate =
        templateWorkspaces.find((w) => capId.startsWith(w.meta.id)) ?? templateWorkspaces[0];

      const [ctrlSnap, vulnSnap, excSnap, soaSnap, mapSnap, logSnap, advSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'capabilities', capId, 'controls'),
            where('ownerId', '==', uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'capabilities', capId, 'vulnerabilities'),
            where('ownerId', '==', uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'capabilities', capId, 'exceptions'),
            where('ownerId', '==', uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'capabilities', capId, 'statements'),
            where('ownerId', '==', uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'capabilities', capId, 'rmadsMappings'),
            where('ownerId', '==', uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'capabilities', capId, 'auditLogs'),
            where('ownerId', '==', uid),
            limit(50)
          )
        ),
        getDocs(
          query(
            collection(db, 'capabilities', capId, 'aiAdvisories'),
            where('ownerId', '==', uid),
            limit(50)
          )
        ),
      ]);

      const controls: AssuranceControl[] = ctrlSnap.docs.map((docItem) => {
        const c = docItem.data();
        return {
          id: docItem.id,
          code: String(c.code),
          principleId: String(c.principleId),
          title: String(c.title),
          currentLevel: Number(c.currentLevel),
          targetLevel: Number(c.targetLevel),
          status: c.status as ControlStatus,
          owner: String(c.controlOwner),
          evidenceAgeDays: Number(c.evidenceAgeDays),
          sourceArtifact: String(c.sourceArtifact),
          rationale: String(c.rationale ?? ''),
          legacyRmadsRef: String(c.legacyRmadsRef ?? ''),
          migratedFromRmads: Boolean(c.migratedFromRmads),
          supplierScoped: Boolean(c.supplierScoped),
          lastUpdated: String(c.lastUpdated),
        };
      });

      const principles: MaturityPrinciple[] = PRINCIPLE_TEMPLATES.map((tpl) => {
        const tplBase = baseTemplate.principles.find((p) => p.id === tpl.id);
        const scoped = controls
          .filter((c) => c.principleId === tpl.id)
          .sort((a, b) => a.code.localeCompare(b.code));
        return {
          ...tpl,
          targetLevel: tplBase?.targetLevel ?? tpl.targetLevel,
          priorQuarterLevel: tplBase?.priorQuarterLevel ?? tpl.priorQuarterLevel,
          controls: scoped,
        };
      });

      const findings: VulnerabilityFinding[] = vulnSnap.docs.map((docItem) => {
        const f = docItem.data();
        return {
          id: docItem.id,
          refCode: String(f.refCode),
          title: String(f.title),
          source: f.source,
          severity: f.severity,
          cve: String(f.cve ?? ''),
          status: f.status as VulnerabilityStatus,
          assignee: String(f.assignee ?? ''),
          detectedAt: String(f.detectedAt),
          slaDueAt: String(f.slaDueAt),
        };
      });

      const exceptions: RiskException[] = excSnap.docs.map((docItem) => {
        const e = docItem.data();
        return {
          id: docItem.id,
          code: String(e.code),
          controlCode: String(e.controlCode),
          title: String(e.title),
          rationale: String(e.rationale),
          compensatingControls: String(e.compensatingControls),
          requestedBy: String(e.requestedBy),
          status: e.status as ExceptionStatus,
          approvedBySro: String(e.approvedBySro ?? ''),
          expiresAt: String(e.expiresAt),
          createdAt: timestampToIso(e.createdAt, '2026-11-01').slice(0, 10),
        };
      });

      const statements: SoaSnapshot[] = soaSnap.docs
        .map((docItem) => {
          const s = docItem.data();
          return {
            id: docItem.id,
            quarter: String(s.quarter),
            overallScore: Number(s.overallScore),
            targetScore: Number(s.targetScore),
            compliancePercent: Number(s.compliancePercent),
            overdueCount: Number(s.overdueCount),
            signerName: String(s.signerName),
            signerTitle: String(s.signerTitle),
            endorsedAt: String(s.endorsedAt),
            residualRiskNotes: String(s.residualRiskNotes),
            reviewCycleDays: Number(s.reviewCycleDays),
            hashDigest: String(s.hashDigest),
            locked: Boolean(s.locked),
          };
        })
        .sort((a, b) => b.endorsedAt.localeCompare(a.endorsedAt));

      const rmadsMappings: RmadsMappingRow[] = mapSnap.docs
        .map((docItem) => {
          const m = docItem.data();
          return {
            id: docItem.id,
            rmadsRef: String(m.rmadsRef),
            rmadsSection: String(m.rmadsSection),
            legacySummary: String(m.legacySummary),
            legacyRating: String(m.legacyRating ?? ''),
            caatPrincipleId: String(m.caatPrincipleId),
            caatEntity: String(m.caatEntity),
            suggestedLevel: Number(m.suggestedLevel),
            confidence: Number(m.confidence),
            status: m.status,
            notes: String(m.notes ?? ''),
          };
        })
        .sort((a, b) => a.rmadsRef.localeCompare(b.rmadsRef));

      const auditLogs: AuditLogEntry[] = logSnap.docs
        .map((docItem) => {
          const l = docItem.data();
          return {
            id: docItem.id,
            timestamp: timestampToIso(l.createdAt, new Date().toISOString()),
            actorName: String(l.actorName),
            actorRole: l.actorRole,
            action: String(l.action),
            outcome: l.outcome,
            entityType: String(l.entityType),
            entityRef: String(l.entityRef),
            summary: String(l.summary),
            beforeState: String(l.beforeState ?? ''),
            afterState: String(l.afterState ?? ''),
          };
        })
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp));

      const aiAdvisories: AiAdvisoryRecord[] = advSnap.docs
        .map((docItem) => {
          const a = docItem.data();
          return {
            id: docItem.id,
            capabilityId: capId,
            advisoryType: a.advisoryType as AiAdvisoryType,
            targetRef: String(a.targetRef ?? ''),
            actorName: String(a.actorName ?? ''),
            actorRole: a.actorRole,
            modelId: String(a.modelId ?? 'gemini-3.5-flash'),
            region: String(a.region ?? 'europe-west2'),
            summary: String(a.summary ?? ''),
            payloadJson: String(a.payloadJson ?? '{}'),
            createdAt: timestampToIso(a.createdAt, new Date().toISOString()),
          };
        })
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      result[capId] = {
        meta: {
          id: capId,
          name: String(d.name),
          tlb: String(d.tlb),
          classification: d.classification,
          lifecycleStage: d.lifecycleStage,
          targetMaturity: Number(d.targetMaturity),
          legacyRmadsId: String(d.legacyRmadsId ?? ''),
          sroName: String(d.sroName),
          systemOwnerName: String(d.systemOwnerName),
          description: baseTemplate.meta.description,
        },
        principles,
        vulnerabilitySeries: baseTemplate.vulnerabilitySeries,
        findings,
        exceptions,
        statements,
        rmadsMappings,
        auditLogs,
        aiAdvisories,
      };
    }

    return result;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function persistControlLevel(
  capId: string,
  controlId: string,
  currentLevel: number,
  lastUpdated: string
): Promise<void> {
  const path = `capabilities/${capId}/controls/${sanitizeDocId(controlId)}`;
  try {
    await updateDoc(doc(db, 'capabilities', capId, 'controls', sanitizeDocId(controlId)), {
      currentLevel,
      evidenceAgeDays: 0,
      lastUpdated: clip(lastUpdated, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistControlStatus(
  capId: string,
  controlId: string,
  status: ControlStatus,
  lastUpdated: string
): Promise<void> {
  const path = `capabilities/${capId}/controls/${sanitizeDocId(controlId)}`;
  try {
    await updateDoc(doc(db, 'capabilities', capId, 'controls', sanitizeDocId(controlId)), {
      status,
      lastUpdated: clip(lastUpdated, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistControlDetails(
  capId: string,
  controlId: string,
  rationale: string,
  sourceArtifact: string,
  lastUpdated: string
): Promise<void> {
  const path = `capabilities/${capId}/controls/${sanitizeDocId(controlId)}`;
  try {
    await updateDoc(doc(db, 'capabilities', capId, 'controls', sanitizeDocId(controlId)), {
      rationale: clip(rationale, 1000),
      sourceArtifact: clip(sourceArtifact || 'Control evidence', 180),
      evidenceAgeDays: 0,
      lastUpdated: clip(lastUpdated, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistNewControls(
  uid: string,
  capId: string,
  controls: AssuranceControl[]
): Promise<void> {
  if (controls.length === 0) return;
  const path = `capabilities/${capId}/controls`;
  try {
    const batch = writeBatch(db);
    for (const ctrl of controls) {
      batch.set(doc(db, 'capabilities', capId, 'controls', sanitizeDocId(ctrl.id)), {
        ownerId: uid,
        capabilityId: capId,
        principleId: ctrl.principleId,
        code: clip(ctrl.code, 32),
        title: clip(ctrl.title, 240),
        currentLevel: ctrl.currentLevel,
        targetLevel: ctrl.targetLevel,
        status: ctrl.status,
        controlOwner: clip(ctrl.owner, 120),
        evidenceAgeDays: ctrl.evidenceAgeDays,
        sourceArtifact: clip(ctrl.sourceArtifact, 180),
        rationale: clip(ctrl.rationale, 1000),
        legacyRmadsRef: clip(ctrl.legacyRmadsRef, 80),
        migratedFromRmads: Boolean(ctrl.migratedFromRmads),
        supplierScoped: Boolean(ctrl.supplierScoped),
        lastUpdated: clip(ctrl.lastUpdated, 32),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistVulnerabilityStatus(
  capId: string,
  findingId: string,
  status: VulnerabilityStatus,
  assignee: string
): Promise<void> {
  const path = `capabilities/${capId}/vulnerabilities/${sanitizeDocId(findingId)}`;
  try {
    await updateDoc(doc(db, 'capabilities', capId, 'vulnerabilities', sanitizeDocId(findingId)), {
      status,
      assignee: clip(assignee, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistNewVulnerabilities(
  uid: string,
  capId: string,
  findings: VulnerabilityFinding[]
): Promise<void> {
  if (findings.length === 0) return;
  const path = `capabilities/${capId}/vulnerabilities`;
  try {
    const batch = writeBatch(db);
    for (const f of findings) {
      batch.set(doc(db, 'capabilities', capId, 'vulnerabilities', sanitizeDocId(f.id)), {
        ownerId: uid,
        capabilityId: capId,
        refCode: clip(f.refCode, 48),
        title: clip(f.title, 240),
        source: f.source,
        severity: f.severity,
        cve: clip(f.cve, 48),
        status: f.status,
        assignee: clip(f.assignee, 120),
        detectedAt: clip(f.detectedAt, 32),
        slaDueAt: clip(f.slaDueAt, 32),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistNewException(
  uid: string,
  capId: string,
  exc: RiskException
): Promise<void> {
  const path = `capabilities/${capId}/exceptions/${sanitizeDocId(exc.id)}`;
  try {
    await setDoc(doc(db, 'capabilities', capId, 'exceptions', sanitizeDocId(exc.id)), {
      ownerId: uid,
      capabilityId: capId,
      code: clip(exc.code, 40),
      controlCode: clip(exc.controlCode, 32),
      title: clip(exc.title, 200),
      rationale: clip(exc.rationale, 1000),
      compensatingControls: clip(exc.compensatingControls, 1000),
      requestedBy: clip(exc.requestedBy, 120),
      status: 'Pending',
      approvedBySro: '',
      expiresAt: clip(exc.expiresAt, 32),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistExceptionDecision(
  capId: string,
  exceptionId: string,
  status: ExceptionStatus,
  approvedBySro: string
): Promise<void> {
  const path = `capabilities/${capId}/exceptions/${sanitizeDocId(exceptionId)}`;
  try {
    await updateDoc(doc(db, 'capabilities', capId, 'exceptions', sanitizeDocId(exceptionId)), {
      status,
      approvedBySro: clip(approvedBySro, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistStatementOfAssurance(
  uid: string,
  capId: string,
  soa: SoaSnapshot
): Promise<void> {
  const path = `capabilities/${capId}/statements/${sanitizeDocId(soa.id)}`;
  try {
    await setDoc(doc(db, 'capabilities', capId, 'statements', sanitizeDocId(soa.id)), {
      ownerId: uid,
      capabilityId: capId,
      quarter: clip(soa.quarter, 24),
      overallScore: soa.overallScore,
      targetScore: soa.targetScore,
      compliancePercent: soa.compliancePercent,
      overdueCount: soa.overdueCount,
      signerName: clip(soa.signerName, 120),
      signerTitle: clip(soa.signerTitle, 120),
      endorsedAt: clip(soa.endorsedAt, 32),
      residualRiskNotes: clip(soa.residualRiskNotes, 2000),
      reviewCycleDays: soa.reviewCycleDays,
      hashDigest: clip(soa.hashDigest, 128),
      locked: true,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistRmadsMappingUpdate(
  capId: string,
  row: RmadsMappingRow
): Promise<void> {
  const path = `capabilities/${capId}/rmadsMappings/${sanitizeDocId(row.id)}`;
  try {
    await updateDoc(doc(db, 'capabilities', capId, 'rmadsMappings', sanitizeDocId(row.id)), {
      caatPrincipleId: row.caatPrincipleId,
      suggestedLevel: row.suggestedLevel,
      status: row.status,
      notes: clip(row.notes, 600),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function persistNewRmadsMappings(
  uid: string,
  capId: string,
  rows: RmadsMappingRow[]
): Promise<void> {
  if (rows.length === 0) return;
  const path = `capabilities/${capId}/rmadsMappings`;
  try {
    const batch = writeBatch(db);
    for (const row of rows) {
      batch.set(doc(db, 'capabilities', capId, 'rmadsMappings', sanitizeDocId(row.id)), {
        ownerId: uid,
        capabilityId: capId,
        rmadsRef: clip(row.rmadsRef, 64),
        rmadsSection: clip(row.rmadsSection, 200),
        legacySummary: clip(row.legacySummary, 1000),
        legacyRating: clip(row.legacyRating, 80),
        caatPrincipleId: row.caatPrincipleId,
        caatEntity: clip(row.caatEntity, 160),
        suggestedLevel: row.suggestedLevel,
        confidence: row.confidence,
        status: row.status,
        notes: clip(row.notes, 600),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistAuditLog(
  uid: string,
  capId: string,
  entry: AuditLogEntry
): Promise<void> {
  const path = `capabilities/${capId}/auditLogs/${sanitizeDocId(entry.id)}`;
  try {
    await setDoc(doc(db, 'capabilities', capId, 'auditLogs', sanitizeDocId(entry.id)), {
      ownerId: uid,
      capabilityId: capId,
      actorUid: uid,
      actorName: clip(entry.actorName, 120),
      actorRole: entry.actorRole,
      action: clip(entry.action, 80),
      outcome: entry.outcome,
      entityType: clip(entry.entityType, 64),
      entityRef: clip(entry.entityRef, 80),
      summary: clip(entry.summary, 500),
      beforeState: clip(entry.beforeState, 400),
      afterState: clip(entry.afterState, 400),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function persistAiAdvisory(
  uid: string,
  capId: string,
  record: AiAdvisoryRecord
): Promise<void> {
  if (record.actorRole === 'supplier') return;
  const path = `capabilities/${capId}/aiAdvisories/${sanitizeDocId(record.id)}`;
  try {
    await setDoc(doc(db, 'capabilities', capId, 'aiAdvisories', sanitizeDocId(record.id)), {
      ownerId: uid,
      capabilityId: capId,
      advisoryType: record.advisoryType,
      targetRef: clip(record.targetRef || 'capability', 80),
      actorName: clip(record.actorName, 120),
      actorRole: record.actorRole,
      modelId: clip(record.modelId || 'gemini-3.5-flash', 64),
      region: clip(record.region || 'europe-west2', 64),
      summary: clip(record.summary, 600),
      payloadJson: clip(record.payloadJson || '{}', 8000),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}
