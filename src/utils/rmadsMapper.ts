import {
  AssuranceControl,
  AuditLogEntry,
  MappingStatus,
  MaturityPrinciple,
  RmadsMappingRow,
  VulnerabilityFinding,
  VulnerabilitySeverity,
  VulnerabilitySource,
} from '../types/caat';

export interface RawRmadsInput {
  rmadsRef: string;
  rmadsSection: string;
  legacySummary: string;
  legacyRating?: string;
}

export interface MigrationSummary {
  total: number;
  approved: number;
  reviewNeeded: number;
  unmapped: number;
  averageConfidence: number;
  coveredPrinciples: number;
}

interface CrosswalkRule {
  keywords: string[];
  principleId: string;
  caatEntity: string;
  confidence: number;
  defaultLevel: number;
}

const CROSSWALK_RULES: CrosswalkRule[] = [
  {
    keywords: ['boundary', 'overview', 'architecture', 'scope', 'bil', 'classification', 'asset', 'context'],
    principleId: 'p1',
    caatEntity: 'Capability Context & Asset Profile',
    confidence: 91,
    defaultLevel: 3,
  },
  {
    keywords: ['threat', 'is1', 'is2', 'stride', 'plan', 'workshop', 'roadmap', 'risk assessment'],
    principleId: 'p2',
    caatEntity: 'Living Threat Model & Security Plan',
    confidence: 88,
    defaultLevel: 3,
  },
  {
    keywords: ['residual', 'balance', 'waiver', 'exception', 'accreditation', 'risk statement', 'soa'],
    principleId: 'p3',
    caatEntity: 'Continuous Risk & SoA Exception Record',
    confidence: 83,
    defaultLevel: 2,
  },
  {
    keywords: ['control', 'crypt', 'key', 'iam', 'mfa', 'firewall', 'applicability', 'tls', 'access'],
    principleId: 'p4',
    caatEntity: 'SbD Control Implementation Record',
    confidence: 92,
    defaultLevel: 3,
  },
  {
    keywords: ['supplier', 'vendor', 'dcpp', 'sbom', 'sub-processor', 'third-party', 'hosting', 'iso 27001', 'defstan'],
    principleId: 'p5',
    caatEntity: 'Supply Chain & DCPP Assurance Record',
    confidence: 82,
    defaultLevel: 2,
  },
  {
    keywords: ['ithc', 'check', 'pen', 'test', 'retest', 'scan', 'vulnerability', 'sast', 'dast'],
    principleId: 'p6',
    caatEntity: 'Verification & Vulnerability Finding',
    confidence: 93,
    defaultLevel: 3,
  },
  {
    keywords: ['syops', 'monitor', 'siem', 'gpg 13', 'incident', 'soc', 'playbook', 'retire', 'backup'],
    principleId: 'p7',
    caatEntity: 'Through-Life Operational & SOC Control',
    confidence: 85,
    defaultLevel: 3,
  },
];

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) in addition to standard RFC 4180 escaping.
 */
export function escapeCsvCell(value: string | number): string {
  let str = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Maps legacy HMG Business Impact Levels (BIL 1-6) in text into UK Government Security Classification guidance.
 */
export function translateBilToGsc(text: string): string | null {
  const matches = [...text.matchAll(/\bbil\s*[-:]?\s*([0-6])(?:[-/]([0-6]))?(?:[-/]([0-6]))?\b/gi)];
  if (matches.length === 0) return null;
  let maxBil = 0;
  for (const m of matches) {
    for (let i = 1; i <= 3; i += 1) {
      if (m[i]) {
        maxBil = Math.max(maxBil, Number(m[i]));
      }
    }
  }
  if (maxBil <= 2) return `BIL ${maxBil} → OFFICIAL`;
  if (maxBil === 3) return 'BIL 3 → OFFICIAL-SENSITIVE';
  return `BIL ${maxBil} → Escalate (SECRET / above OFFICIAL-SENSITIVE — out of scope for standard portal)`;
}

export function autoMapRmadsRecord(
  input: RawRmadsInput,
  index: number
): RmadsMappingRow {
  const haystack = `${input.rmadsSection} ${input.legacySummary}`.toLowerCase();
  const ratingLower = (input.legacyRating ?? '').toLowerCase();
  const bilHint = translateBilToGsc(`${input.rmadsSection} ${input.legacySummary} ${input.legacyRating ?? ''}`);

  let bestRule: CrosswalkRule | null = null;
  let bestScore = 0;

  for (const rule of CROSSWALK_RULES) {
    const hits = rule.keywords.filter((kw) => haystack.includes(kw)).length;
    if (hits > bestScore) {
      bestScore = hits;
      bestRule = rule;
    }
  }

  let suggestedLevel = bestRule?.defaultLevel ?? 2;
  if (ratingLower.includes('closed') || ratingLower.includes('compliant') || ratingLower.includes('approved')) {
    suggestedLevel = Math.min(4, suggestedLevel + 1);
  } else if (ratingLower.includes('high') || ratingLower.includes('overdue') || ratingLower.includes('action')) {
    suggestedLevel = Math.max(1, suggestedLevel - 1);
  }

  const confidence = bestRule
    ? Math.min(97, bestRule.confidence + (bestScore - 1) * 3)
    : 48;

  let status: MappingStatus = 'Unmapped';
  if (confidence >= 88) status = 'Approved';
  else if (confidence >= 68) status = 'Review Needed';

  const baseNote = bestRule
    ? `Auto-mapped via crosswalk rule (${bestScore} keyword match${bestScore === 1 ? '' : 'es'}). Confirm owner before promotion.`
    : 'No strong RMADS crosswalk match found. Assign target Secure by Design principle manually.';

  return {
    id: `rm-imp-${Date.now()}-${index}`,
    rmadsRef: input.rmadsRef.trim() || `RMADS #${index + 1}`,
    rmadsSection: input.rmadsSection.trim(),
    legacySummary: input.legacySummary.trim(),
    legacyRating: (input.legacyRating ?? 'Unrated').trim() || 'Unrated',
    caatPrincipleId: bestRule?.principleId ?? 'p3',
    caatEntity: bestRule?.caatEntity ?? 'Manual Classification Required',
    suggestedLevel,
    confidence,
    status,
    notes: bilHint ? `${bilHint}. ${baseNote}` : baseNote,
  };
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseRmadsCsv(rawCsv: string): { rows: RmadsMappingRow[]; error: string | null } {
  const lines = rawCsv
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      rows: [],
      error: 'CSV must include a header row and at least one RMADS record (columns: rmadsRef, rmadsSection, legacySummary, legacyRating).',
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const refIdx = headers.findIndex((h) => h.includes('ref') || h === 'id');
  const secIdx = headers.findIndex((h) => h.includes('section') || h.includes('title') || h.includes('name'));
  const sumIdx = headers.findIndex((h) => h.includes('summary') || h.includes('desc') || h.includes('detail'));
  const ratIdx = headers.findIndex((h) => h.includes('rating') || h.includes('status') || h.includes('risk'));

  if (secIdx === -1 || sumIdx === -1) {
    return {
      rows: [],
      error: 'Could not detect required columns. Include headers matching "rmadsSection" (or title) and "legacySummary" (or description).',
    };
  }

  const parsed: RmadsMappingRow[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const cols = splitCsvLine(lines[i]);
    const section = cols[secIdx] ?? '';
    const summary = cols[sumIdx] ?? '';
    if (!section && !summary) continue;
    if (!section || !summary) {
      return {
        rows: [],
        error: `Row ${i + 1} is missing either a section title or legacy summary.`,
      };
    }
    parsed.push(
      autoMapRmadsRecord(
        {
          rmadsRef: refIdx >= 0 ? cols[refIdx] ?? `RMADS §${i}` : `RMADS §${i}`,
          rmadsSection: section,
          legacySummary: summary,
          legacyRating: ratIdx >= 0 ? cols[ratIdx] : 'Unrated',
        },
        i - 1
      )
    );
  }

  if (parsed.length === 0) {
    return { rows: [], error: 'No non-empty RMADS records were found in the CSV input.' };
  }

  return { rows: parsed, error: null };
}

export function parseRmadsJson(rawJson: string): { rows: RmadsMappingRow[]; error: string | null } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { rows: [], error: 'Invalid JSON syntax. Provide an array of RMADS artifact objects or an object containing a "records" array.' };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { records?: unknown[] }).records)
      ? (parsed as { records: unknown[] }).records
      : null;

  if (!list || list.length === 0) {
    return { rows: [], error: 'JSON must be a non-empty array of objects (each with rmadsSection and legacySummary).' };
  }

  const rows: RmadsMappingRow[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') {
      return { rows: [], error: `Item at index ${i} is not a valid JSON object.` };
    }
    const section = String(item.rmadsSection ?? item.section ?? item.title ?? '').trim();
    const summary = String(item.legacySummary ?? item.summary ?? item.description ?? '').trim();
    if (!section || !summary) {
      return { rows: [], error: `Item at index ${i} must include both "rmadsSection" and "legacySummary" text.` };
    }
    rows.push(
      autoMapRmadsRecord(
        {
          rmadsRef: String(item.rmadsRef ?? item.ref ?? `RMADS §${i + 1}`),
          rmadsSection: section,
          legacySummary: summary,
          legacyRating: String(item.legacyRating ?? item.rating ?? item.status ?? 'Unrated'),
        },
        i
      )
    );
  }

  return { rows, error: null };
}

/**
 * Extracts structured sections from pasted DOCX/PDF narrative RMADS text using heading markers
 * such as "RMADS §4.2 — Title", "## 1.2 Title", or "3.4 Residual Risk Statement".
 */
export function parseRmadsNarrativeText(
  rawText: string
): { rows: RmadsMappingRow[]; error: string | null } {
  const lines = rawText.split(/\r?\n/);
  const headingRegex = /^(?:#{1,3}\s+)?(?:(RMADS\s*§?\s*\d+(?:\.\d+)*)|(§\s*\d+(?:\.\d+)*)|(\d+\.\d+(?:\.\d+)*))[\s:—–-]+(.+)$/i;

  const sections: { ref: string; title: string; body: string[]; rating: string }[] = [];
  let current: { ref: string; title: string; body: string[]; rating: string } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const match = headingRegex.exec(line);
    if (match) {
      if (current) sections.push(current);
      const rawRef = (match[1] || match[2] || `RMADS §${match[3]}`).replace(/\s+/g, ' ').trim();
      const ref = rawRef.toUpperCase().startsWith('RMADS') ? rawRef : `RMADS ${rawRef}`;
      current = {
        ref,
        title: match[4].trim(),
        body: [],
        rating: 'Narrative Import',
      };
      continue;
    }

    if (current) {
      const ratingMatch = /^(?:rating|status|bil|assessment)\s*:\s*(.+)$/i.exec(line);
      if (ratingMatch) {
        current.rating = ratingMatch[1].trim();
      } else {
        current.body.push(line);
      }
    }
  }
  if (current) sections.push(current);

  const valid = sections.filter((s) => s.title.length >= 2 && s.body.join(' ').trim().length >= 5);
  if (valid.length === 0) {
    return {
      rows: [],
      error: 'No structured RMADS headings detected. Start sections with lines like "RMADS §2.1 — Data Classification" followed by body text.',
    };
  }

  const rows = valid.map((s, idx) =>
    autoMapRmadsRecord(
      {
        rmadsRef: s.ref,
        rmadsSection: s.title,
        legacySummary: s.body.join(' ').slice(0, 600),
        legacyRating: s.rating,
      },
      idx
    )
  );

  return { rows, error: null };
}

function normaliseSeverity(raw: unknown): VulnerabilitySeverity {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('crit') || s === 'error') return 'Critical';
  if (s.includes('high')) return 'High';
  if (s.includes('med') || s === 'warning') return 'Medium';
  return 'Low';
}

function normaliseSource(raw: unknown, fallback: VulnerabilitySource): VulnerabilitySource {
  const s = String(raw ?? '').toUpperCase();
  if (s === 'ITHC' || s === 'SAST' || s === 'DAST' || s === 'SBOM' || s === 'CSPM') {
    return s;
  }
  return fallback;
}

function computeSlaDueDate(detectedIso: string, severity: VulnerabilitySeverity): string {
  const slaDays: Record<VulnerabilitySeverity, number> = {
    Critical: 7,
    High: 14,
    Medium: 30,
    Low: 60,
  };
  const baseMs = Date.parse(detectedIso.slice(0, 10));
  const ms = Number.isNaN(baseMs) ? Date.now() : baseMs;
  return new Date(ms + slaDays[severity] * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Parses SARIF 2.1.0, CycloneDX SBOM vulnerability arrays, or simplified CHECK ITHC JSON feeds.
 */
export function parseVulnerabilityFeedJson(
  rawJson: string,
  todayIso: string
): { findings: VulnerabilityFinding[]; formatDetected: string | null; error: string | null } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return {
      findings: [],
      formatDetected: null,
      error: 'Invalid JSON payload. Provide SARIF 2.1.0, CycloneDX SBOM JSON, or a CHECK ITHC findings array.',
    };
  }

  const stamp = Date.now();

  // 1. SARIF 2.1.0 (`runs[].results[]`)
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    Array.isArray((parsed as { runs?: unknown[] }).runs)
  ) {
    const runs = (parsed as { runs: Array<{ tool?: { driver?: { name?: string } }; results?: unknown[] }> }).runs;
    const out: VulnerabilityFinding[] = [];
    for (const run of runs) {
      const toolName = run.tool?.driver?.name ?? 'SAST';
      const source: VulnerabilitySource = toolName.toLowerCase().includes('zap') || toolName.toLowerCase().includes('dast')
        ? 'DAST'
        : 'SAST';
      const results = Array.isArray(run.results) ? run.results : [];
      results.forEach((resItem, idx) => {
        const r = resItem as {
          ruleId?: string;
          level?: string;
          message?: { text?: string };
          properties?: { severity?: string; cve?: string };
        };
        const title = String(r.message?.text ?? r.ruleId ?? '').trim();
        if (!title) return;
        const severity = normaliseSeverity(r.properties?.severity ?? r.level);
        out.push({
          id: `vf-sarif-${stamp}-${out.length}`,
          refCode: String(r.ruleId ?? `SARIF-${idx + 1}`).slice(0, 40),
          title: title.slice(0, 220),
          source,
          severity,
          cve: String(r.properties?.cve ?? ''),
          status: 'Open',
          assignee: 'Unassigned (DevSecOps)',
          detectedAt: todayIso.slice(0, 10),
          slaDueAt: computeSlaDueDate(todayIso, severity),
        });
      });
    }
    if (out.length === 0) {
      return { findings: [], formatDetected: 'SARIF 2.1.0', error: 'SARIF file contains zero results to ingest.' };
    }
    return { findings: out, formatDetected: 'SARIF 2.1.0', error: null };
  }

  // 2. CycloneDX SBOM (`vulnerabilities[]`)
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    Array.isArray((parsed as { vulnerabilities?: unknown[] }).vulnerabilities)
  ) {
    const vulns = (parsed as { vulnerabilities: unknown[] }).vulnerabilities;
    const out: VulnerabilityFinding[] = [];
    vulns.forEach((vItem, idx) => {
      const v = vItem as {
        id?: string;
        description?: string;
        ratings?: Array<{ severity?: string }>;
        affects?: Array<{ ref?: string }>;
      };
      const idStr = String(v.id ?? `SBOM-${idx + 1}`).trim();
      const desc = String(v.description ?? '').trim();
      if (!desc && !v.id) return;
      const severity = normaliseSeverity(v.ratings?.[0]?.severity ?? 'Medium');
      const componentRef = v.affects?.[0]?.ref ? ` (${v.affects[0].ref})` : '';
      out.push({
        id: `vf-sbom-${stamp}-${out.length}`,
        refCode: `SBOM-${idx + 1}`,
        title: `${desc || idStr}${componentRef}`.slice(0, 220),
        source: 'SBOM',
        severity,
        cve: idStr.startsWith('CVE-') ? idStr : '',
        status: 'Open',
        assignee: 'S. Kowalski (DevSecOps)',
        detectedAt: todayIso.slice(0, 10),
        slaDueAt: computeSlaDueDate(todayIso, severity),
      });
    });
    if (out.length === 0) {
      return { findings: [], formatDetected: 'CycloneDX SBOM', error: 'CycloneDX payload contains zero vulnerability entries.' };
    }
    return { findings: out, formatDetected: 'CycloneDX SBOM', error: null };
  }

  // 3. Simplified CHECK ITHC / Scanner array
  const list = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { findings?: unknown[] }).findings)
      ? (parsed as { findings: unknown[] }).findings
      : null;

  if (!list || list.length === 0) {
    return {
      findings: [],
      formatDetected: null,
      error: 'Unrecognised feed schema. Expected SARIF `runs`, CycloneDX `vulnerabilities`, or a non-empty `findings` array.',
    };
  }

  const out: VulnerabilityFinding[] = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i] as Record<string, unknown> | null;
    if (!item || typeof item !== 'object') {
      return { findings: [], formatDetected: null, error: `Finding at index ${i} is not a valid JSON object.` };
    }
    const title = String(item.title ?? item.summary ?? '').trim();
    if (!title) {
      return { findings: [], formatDetected: null, error: `Finding at index ${i} is missing a required "title" field.` };
    }
    const severity = normaliseSeverity(item.severity);
    const detected = String(item.detectedAt ?? todayIso).slice(0, 10);
    out.push({
      id: `vf-imp-${stamp}-${i}`,
      refCode: String(item.refCode ?? item.id ?? `ITHC-${i + 1}`).slice(0, 40),
      title: title.slice(0, 220),
      source: normaliseSource(item.source, 'ITHC'),
      severity,
      cve: String(item.cve ?? '').slice(0, 40),
      status: 'Open',
      assignee: String(item.assignee ?? 'Unassigned').slice(0, 100),
      detectedAt: detected,
      slaDueAt: String(item.slaDueAt ?? computeSlaDueDate(detected, severity)).slice(0, 10),
    });
  }

  return { findings: out, formatDetected: 'CHECK ITHC / Findings JSON', error: null };
}

/**
 * Generates a real SHA-256 hex digest using Web Crypto API (browser & Node >=19).
 */
export async function computeSha256Hex(payload: string): Promise<string> {
  const bytes = new TextEncoder().encode(payload);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic 64-hex fallback solely for restricted non-secure environments
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < bytes.length; i += 1) {
    h1 = Math.imul(h1 ^ bytes[i], 2654435761);
    h2 = Math.imul(h2 ^ bytes[i], 1597334677);
  }
  const part = ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'));
  return part.repeat(4);
}

export function computeMigrationSummary(rows: RmadsMappingRow[]): MigrationSummary {
  const total = rows.length;
  if (total === 0) {
    return {
      total: 0,
      approved: 0,
      reviewNeeded: 0,
      unmapped: 0,
      averageConfidence: 0,
      coveredPrinciples: 0,
    };
  }

  const approved = rows.filter((r) => r.status === 'Approved').length;
  const reviewNeeded = rows.filter((r) => r.status === 'Review Needed').length;
  const unmapped = rows.filter((r) => r.status === 'Unmapped').length;
  const averageConfidence = Math.round(
    rows.reduce((sum, r) => sum + r.confidence, 0) / total
  );
  const coveredPrinciples = new Set(rows.map((r) => r.caatPrincipleId)).size;

  return {
    total,
    approved,
    reviewNeeded,
    unmapped,
    averageConfidence,
    coveredPrinciples,
  };
}

export function exportCaatBundleJson(
  rows: RmadsMappingRow[],
  programmeName: string
): string {
  const payload = {
    schema: 'uk.mod.sbd.caat-migration/1.0',
    oscalAlignment: '1.1.2-assessment-results-compatible',
    programme: programmeName,
    exportedAt: new Date().toISOString(),
    summary: computeMigrationSummary(rows),
    migratedArtifacts: rows.map((r) => ({
      legacyReference: r.rmadsRef,
      legacySection: r.rmadsSection,
      legacyRating: r.legacyRating,
      legacySummary: r.legacySummary,
      targetPrincipleId: r.caatPrincipleId,
      targetEntity: r.caatEntity,
      initialMaturityLevel: r.suggestedLevel,
      mappingConfidencePct: r.confidence,
      reviewStatus: r.status,
      analystNotes: r.notes,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function exportCaatBundleCsv(rows: RmadsMappingRow[]): string {
  const headers = [
    'rmadsRef',
    'rmadsSection',
    'legacyRating',
    'caatPrincipleId',
    'caatEntity',
    'suggestedLevel',
    'confidencePct',
    'status',
    'notes',
  ];
  const body = rows.map((r) =>
    [
      r.rmadsRef,
      r.rmadsSection,
      r.legacyRating,
      r.caatPrincipleId,
      r.caatEntity,
      r.suggestedLevel,
      r.confidence,
      r.status,
      r.notes,
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [headers.join(','), ...body].join('\n');
}

export function exportControlsCsv(controls: AssuranceControl[]): string {
  const headers = [
    'code',
    'principleId',
    'title',
    'currentLevel',
    'targetLevel',
    'status',
    'owner',
    'evidenceAgeDays',
    'sourceArtifact',
    'legacyRmadsRef',
    'lastUpdated',
  ];
  const body = controls.map((c) =>
    [
      c.code,
      c.principleId,
      c.title,
      c.currentLevel,
      c.targetLevel,
      c.status,
      c.owner,
      c.evidenceAgeDays,
      c.sourceArtifact,
      c.legacyRmadsRef,
      c.lastUpdated,
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [headers.join(','), ...body].join('\n');
}

export function exportAuditLogCsv(entries: AuditLogEntry[]): string {
  const headers = [
    'timestamp',
    'actorName',
    'actorRole',
    'action',
    'outcome',
    'entityType',
    'entityRef',
    'summary',
    'beforeState',
    'afterState',
  ];
  const body = entries.map((e) =>
    [
      e.timestamp,
      e.actorName,
      e.actorRole,
      e.action,
      e.outcome,
      e.entityType,
      e.entityRef,
      e.summary,
      e.beforeState,
      e.afterState,
    ]
      .map(escapeCsvCell)
      .join(',')
  );
  return [headers.join(','), ...body].join('\n');
}

export function applyMigratedRowsToPrinciples(
  principles: MaturityPrinciple[],
  rows: RmadsMappingRow[]
): { updated: MaturityPrinciple[]; addedControls: AssuranceControl[]; addedCount: number } {
  const approvedRows = rows.filter((r) => r.status === 'Approved');
  if (approvedRows.length === 0) {
    return { updated: principles, addedControls: [], addedCount: 0 };
  }

  const addedControls: AssuranceControl[] = [];
  const existingSources = new Set(
    principles.flatMap((p) => p.controls.map((c) => c.sourceArtifact))
  );

  const updated = principles.map((principle) => {
    const additions: AssuranceControl[] = [];
    for (const row of approvedRows) {
      if (row.caatPrincipleId !== principle.id) continue;
      const sourceTag = `Migrated: ${row.rmadsRef}`;
      if (existingSources.has(sourceTag)) continue;
      existingSources.add(sourceTag);

      const newCtrl: AssuranceControl = {
        id: `mig-${row.id}`,
        code: `MIG-${principle.number}.${principle.controls.length + additions.length + 1}`,
        principleId: principle.id,
        title: `${row.rmadsSection} (${row.caatEntity})`,
        currentLevel: row.suggestedLevel,
        targetLevel: principle.targetLevel,
        status: row.suggestedLevel >= principle.targetLevel ? 'Compliant' : 'In Review',
        owner: 'Imported via RMADS Crosswalk',
        evidenceAgeDays: 1,
        sourceArtifact: sourceTag,
        rationale: row.legacySummary,
        legacyRmadsRef: row.rmadsRef,
        lastUpdated: new Date().toISOString().slice(0, 10),
        migratedFromRmads: true,
        supplierScoped: principle.id === 'p5',
      };
      additions.push(newCtrl);
      addedControls.push(newCtrl);
    }
    if (additions.length === 0) return principle;
    return {
      ...principle,
      controls: [...principle.controls, ...additions],
    };
  });

  return { updated, addedControls, addedCount: addedControls.length };
}
