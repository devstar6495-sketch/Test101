import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Lock,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { ROLE_META, TODAY_ISO } from '../data/caatSeed';
import {
  AuditLogEntry,
  PermissionLevel,
  RbacCapabilityRow,
  StakeholderRole,
} from '../types/caat';
import { canRolePerform } from '../utils/maturityCalc';
import { exportAuditLogCsv } from '../utils/rmadsMapper';
import { downloadTextFile } from '../utils/exportFile';
import { DefenceImageBanner } from './DefenceImageBanner';

interface GovernanceAuditViewProps {
  capabilityName: string;
  activeRole: StakeholderRole;
  onChangeRole: (role: StakeholderRole) => void;
  matrix: RbacCapabilityRow[];
  onUpdatePermission: (rowId: string, role: StakeholderRole, next: PermissionLevel) => void;
  onResetMatrix: () => void;
  auditLogs: AuditLogEntry[];
  onRecordDeniedAction: (action: string, entityType: string, entityRef: string, summary: string) => void;
}

const ALL_ROLES: StakeholderRole[] = [
  'sro',
  'system_owner',
  'assurance',
  'operational',
  'supplier',
];

const LEVEL_ORDER: PermissionLevel[] = [
  'Full',
  'Approve',
  'Edit',
  'Submit',
  'Read',
  'None',
];

function getPermissionTextStyle(level: PermissionLevel): string {
  switch (level) {
    case 'Full':
      return 'text-[#1d70b8] font-semibold';
    case 'Approve':
      return 'text-[#00703c] font-semibold';
    case 'Edit':
      return 'text-[#0b0c0c] font-medium';
    case 'Submit':
      return 'text-[#B45309] font-medium';
    case 'Read':
      return 'text-[#475569]';
    case 'None':
      return 'text-[#94A3B8]';
  }
}

export const GovernanceAuditView: React.FC<GovernanceAuditViewProps> = ({
  capabilityName,
  activeRole,
  onChangeRole,
  matrix,
  onUpdatePermission,
  onResetMatrix,
  auditLogs,
  onRecordDeniedAction,
}) => {
  const [subTab, setSubTab] = useState<'rbac' | 'audit'>('rbac');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | 'Allowed' | 'Denied'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const canViewAudit = canRolePerform(activeRole, 'view_audit_log');

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (outcomeFilter !== 'all' && entry.outcome !== outcomeFilter) return false;
      if (
        q &&
        !entry.action.toLowerCase().includes(q) &&
        !entry.actorName.toLowerCase().includes(q) &&
        !entry.entityRef.toLowerCase().includes(q) &&
        !entry.summary.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [auditLogs, outcomeFilter, searchQuery]);

  const cyclePermission = (rowId: string, role: StakeholderRole, current: PermissionLevel) => {
    const idx = LEVEL_ORDER.indexOf(current);
    const next = LEVEL_ORDER[(idx + 1) % LEVEL_ORDER.length];
    onUpdatePermission(rowId, role, next);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <DefenceImageBanner
        imageKey="aviation"
        compact
        title="RBAC Governance & Audit Trail"
        subtitle={`Inspect and configure least-privilege MOD stakeholder permissions, and monitor the append-only tamper-evident audit log for ${capabilityName}.`}
        actions={
          <div
            className="inline-flex border border-white/35 bg-[#0E223D]/70"
            role="tablist"
            aria-label="Governance sections"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'rbac'}
              onClick={() => setSubTab('rbac')}
              className={`px-3.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                subTab === 'rbac'
                  ? 'bg-white text-[#1d70b8]'
                  : 'text-white/90 hover:text-white hover:bg-white/10'
              }`}
            >
              RBAC Matrix (10×5)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'audit'}
              onClick={() => setSubTab('audit')}
              className={`px-3.5 py-1.5 text-xs font-medium whitespace-nowrap tabular-nums ${
                subTab === 'audit'
                  ? 'bg-white text-[#1d70b8]'
                  : 'text-white/90 hover:text-white hover:bg-white/10'
              }`}
            >
              Audit Trail ({auditLogs.length})
            </button>
          </div>
        }
      />

      {subTab === 'rbac' ? (
        <>
          {/* Stakeholder Perspective Cards */}
          <section className="bg-white border border-[#E2E6EC]">
            <div className="px-6 py-3.5 border-b border-[#E2E6EC] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#0b0c0c]">
                Stakeholder Profiles &amp; Live Perspective Switcher
              </h2>
              <button
                type="button"
                onClick={onResetMatrix}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0b0c0c]"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset Defaults
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-[#E2E6EC]">
              {ALL_ROLES.map((role) => {
                const isActive = activeRole === role;
                const meta = ROLE_META[role];
                return (
                  <div
                    key={role}
                    className={`p-5 flex flex-col justify-between gap-3 ${
                      isActive ? 'bg-[#f3f2f1]' : 'bg-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[13.5px] font-semibold text-[#0b0c0c]">
                          {meta.shortLabel}
                        </h3>
                        {isActive && (
                          <span className="font-mono text-[11px] font-semibold text-[#1d70b8]">
                            ACTIVE
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-xs text-[#475569] leading-relaxed">
                        {meta.focus}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onChangeRole(role)}
                      disabled={isActive}
                      className={`w-full py-1.5 text-xs font-medium border transition-colors ${
                        isActive
                          ? 'bg-[#1d70b8] text-white border-[#1d70b8] cursor-default'
                          : 'bg-white text-[#1d70b8] border-[#CBD3DE] hover:bg-[#f4f8fb]'
                      }`}
                    >
                      {isActive ? 'Current Role' : `Preview as ${meta.shortLabel}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Interactive Permission Matrix */}
          <section className="bg-white border border-[#E2E6EC]">
            <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#0b0c0c]">
                  Capability Permissions Matrix
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Click any cell to cycle policy target: Full · Approve · Edit · Submit · Read · None
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                <span className="text-[#1d70b8] font-semibold">Full</span>
                <span className="text-[#00703c] font-semibold">Approve</span>
                <span className="text-[#0b0c0c] font-medium">Edit</span>
                <span className="text-[#B45309] font-medium">Submit</span>
                <span className="text-[#475569]">Read</span>
                <span className="text-[#94A3B8]">None</span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC]">
                    <th className="py-3 px-6 font-semibold text-[#0b0c0c] min-w-[280px]">
                      Capability
                    </th>
                    <th className="py-3 px-4 font-semibold text-[#0b0c0c] whitespace-nowrap">
                      Domain
                    </th>
                    {ALL_ROLES.map((role) => (
                      <th
                        key={role}
                        className={`py-3 px-4 font-semibold text-center whitespace-nowrap ${
                          activeRole === role ? 'text-[#1d70b8] underline underline-offset-4' : 'text-[#0b0c0c]'
                        }`}
                      >
                        {ROLE_META[role].shortLabel}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E6EC]">
                  {matrix.map((row) => (
                    <tr key={row.id} className="hover:bg-[#f3f2f1]/60">
                      <td className="py-3 px-6">
                        <div className="font-medium text-[#0b0c0c]">{row.capability}</div>
                        <div className="text-xs text-[#64748B] mt-0.5">{row.description}</div>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#64748B] whitespace-nowrap">
                        {row.category}
                      </td>
                      {ALL_ROLES.map((role) => {
                        const level = row.permissions[role];
                        return (
                          <td key={role} className="py-2 px-2 text-center">
                            <button
                              type="button"
                              onClick={() => cyclePermission(row.id, role, level)}
                              aria-label={`Change ${row.capability} permission for ${ROLE_META[role].shortLabel}, currently ${level}`}
                              className={`w-full min-h-[36px] px-2 py-1.5 text-xs transition-colors hover:bg-[#f4f8fb] whitespace-nowrap ${getPermissionTextStyle(
                                level
                              )}`}
                            >
                              {level}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : !canViewAudit ? (
        <div className="bg-white border border-[#E2E6EC] p-10 text-center space-y-3">
          <Lock className="w-6 h-6 text-[#1d70b8] mx-auto" aria-hidden="true" />
          <h2 className="text-base font-bold text-[#0b0c0c]">
            Audit Log Access Restricted
          </h2>
          <p className="text-sm text-[#475569] max-w-md mx-auto">
            The tamper-evident audit trail is accessible only to the <strong>SRO</strong>, <strong>Assurance Team</strong>, and <strong>System Owner</strong> roles. Switch active role above to inspect logged events.
          </p>
        </div>
      ) : (
        <section className="bg-white border border-[#E2E6EC]">
          <div className="px-6 py-4 border-b border-[#E2E6EC] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'Allowed', 'Denied'] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setOutcomeFilter(o)}
                  className={`px-2.5 py-1 text-xs font-medium border whitespace-nowrap ${
                    outcomeFilter === o
                      ? 'bg-[#1d70b8] text-white border-[#1d70b8]'
                      : 'bg-white text-[#475569] border-[#E2E6EC]'
                  }`}
                >
                  {o === 'all' ? `All Events (${auditLogs.length})` : o}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search action, actor, ref..."
                  aria-label="Search audit trail"
                  className="pl-8 pr-3 py-1.5 text-xs border border-[#CBD3DE] w-48"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  onRecordDeniedAction(
                    'DELETE_AUDIT_LOG',
                    'AuditLogEvent',
                    'ALL',
                    'Blocked attempted mutation of append-only tamper-evident audit log (Firestore rule: allow update, delete: if false).'
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-[#d4351c] bg-white border border-[#CBD3DE] hover:bg-[#FEF2F2] whitespace-nowrap"
              >
                Simulate Denied Check
              </button>

              <button
                type="button"
                onClick={() =>
                  downloadTextFile(
                    `caat-audit-log-${TODAY_ISO}.csv`,
                    exportAuditLogCsv(filteredLogs),
                    'text/csv;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#0b0c0c] bg-white border border-[#CBD3DE] hover:bg-[#f3f2f1] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="bg-[#f3f2f1] border-b border-[#E2E6EC] text-xs text-[#475569]">
                  <th className="py-2.5 px-6 font-semibold whitespace-nowrap">Timestamp (UTC)</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Actor / Role</th>
                  <th className="py-2.5 px-3 font-semibold whitespace-nowrap">Action &amp; Outcome</th>
                  <th className="py-2.5 px-4 font-semibold min-w-[240px]">Summary</th>
                  <th className="py-2.5 px-4 font-semibold whitespace-nowrap">Before → After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E6EC]">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 px-6 text-center text-sm text-[#64748B]">
                      No audit records match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#f3f2f1]/60">
                      <td className="py-3 px-6 font-mono text-[11.5px] text-[#475569] whitespace-nowrap tabular-nums align-top">
                        {entry.timestamp.replace('T', ' ').slice(0, 19)}
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        <div className="font-medium text-[#0b0c0c]">{entry.actorName}</div>
                        <div className="text-[11px] text-[#64748B]">
                          {ROLE_META[entry.actorRole]?.shortLabel ?? entry.actorRole}
                        </div>
                      </td>
                      <td className="py-3 px-3 align-top whitespace-nowrap">
                        <div className="font-mono text-[11.5px] font-semibold text-[#1d70b8]">
                          {entry.action}
                        </div>
                        <div
                          className={`inline-flex items-center gap-1 text-[11px] mt-0.5 font-semibold ${
                            entry.outcome === 'Allowed' ? 'text-[#00703c]' : 'text-[#d4351c]'
                          }`}
                        >
                          {entry.outcome === 'Allowed' ? (
                            <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                          )}
                          {entry.outcome} · {entry.entityRef}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#334155] align-top leading-relaxed">
                        {entry.summary}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-[#475569] align-top whitespace-nowrap">
                        <div>{entry.beforeState || '—'}</div>
                        <div className="text-[#0b0c0c] mt-0.5">→ {entry.afterState || '—'}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
