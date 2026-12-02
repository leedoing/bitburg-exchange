// Fixed DDSQL templates only: nothing from the browser is interpolated into these queries.
import { tableQuery } from '@datadog/action-catalog/dd/ddsql';

import { SIEM_WINDOW_DAYS, type FindingCount, type SecurityData, type SecurityFinding, type SecuritySignal } from './shared/types';

const SIGNALS_LIMIT = 500;

// The GitHub repository is leedoing/bitburg-exchange (no "s"), so both spellings are in scope.
const FINDINGS_FILTER = '@status:open -@workflow.mute.is_muted:true (@resource_name:*bitsburg* OR @resource_name:*bitburg*)';

// Exact counts at any volume (vulnerability scans can add thousands of findings).
const COUNTS_SQL = `
SELECT finding_type, resource_type, resource_name, severity, COUNT(*) AS n
FROM dd.security_findings(
    columns => ARRAY['@finding_type', '@resource_type', '@resource_name', '@severity'],
    filter => '${FINDINGS_FILTER}'
) AS (finding_type VARCHAR, resource_type VARCHAR, resource_name VARCHAR, severity VARCHAR)
GROUP BY finding_type, resource_type, resource_name, severity
ORDER BY n DESC
LIMIT 1000`;

const LIST_SELECT = `
SELECT finding_id, finding_type, resource_name, resource_type, severity, title, rule_name,
       package_name, package_version, remediation, filename, has_exploit, score, first_seen
FROM dd.security_findings(
    columns => ARRAY['@finding_id', '@finding_type', '@resource_name', '@resource_type', '@severity', '@title', '@rule.name',
                     '@package.name', '@package.version', '@remediation.description', '@code_location.filename',
                     '@risk.has_exploit_available', '@severity_details.adjusted.score', '@first_seen_at'],
    filter => '${FINDINGS_FILTER} %EXTRA%'
) AS (finding_id VARCHAR, finding_type VARCHAR, resource_name VARCHAR, resource_type VARCHAR, severity VARCHAR, title VARCHAR,
      rule_name VARCHAR, package_name VARCHAR, package_version VARCHAR, remediation VARCHAR, filename VARCHAR,
      has_exploit BOOLEAN, score DOUBLE, first_seen BIGINT)`;

const PRIORITY_SQL = `${LIST_SELECT.replace('%EXTRA%', '@severity:(critical OR high)')}
ORDER BY score DESC NULLS LAST
LIMIT 100`;

const CONFIG_SQL = `${LIST_SELECT.replace('%EXTRA%', '@finding_type:(misconfiguration OR iac_misconfiguration OR sensitive_data OR identity_risk OR attack_path)')}
LIMIT 200`;

// '@timestamp' comes back empty from dd.security_signals; 'timestamp' is the signal time.
const SIGNALS_SQL = `
SELECT ts, signal_id, rule_name, severity, triage, source
FROM dd.security_signals(
    columns => ARRAY['timestamp', 'event_tracker_id', '@workflow.rule.name', 'status', '@workflow.triage.state', 'source'],
    filter => '@workflow.rule.type:("Log Detection" OR "Signal Correlation")',
    from_timestamp => now() - interval '${SIEM_WINDOW_DAYS} days',
    to_timestamp => now()
) AS (ts TIMESTAMP, signal_id VARCHAR, rule_name VARCHAR, severity VARCHAR, triage VARCHAR, source VARCHAR)
ORDER BY ts DESC
LIMIT ${SIGNALS_LIMIT}`;

type Row = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : null;
};

function toCount(r: Row): FindingCount {
    return {
        type: str(r.finding_type) ?? 'unknown',
        resourceType: str(r.resource_type) ?? '',
        resource: str(r.resource_name) ?? '',
        severity: (str(r.severity) ?? 'unknown').toLowerCase(),
        n: num(r.n) ?? 0,
    };
}

function toFinding(r: Row): SecurityFinding | null {
    const id = str(r.finding_id);
    if (!id) return null;
    return {
        id,
        type: str(r.finding_type) ?? 'unknown',
        resource: str(r.resource_name) ?? '',
        resourceType: str(r.resource_type) ?? '',
        severity: (str(r.severity) ?? 'unknown').toLowerCase(),
        title: str(r.title) ?? str(r.rule_name) ?? id,
        rule: str(r.rule_name),
        pkg: str(r.package_name),
        pkgVersion: str(r.package_version),
        remediation: str(r.remediation),
        file: str(r.filename),
        exploit: r.has_exploit === true || r.has_exploit === 'true',
        score: num(r.score),
        firstSeen: num(r.first_seen),
    };
}

/** DDSQL TIMESTAMP values are UTC; without a zone suffix Date.parse would read them as local time. */
function parseTs(v: unknown): number {
    if (typeof v === 'number') return v;
    if (typeof v !== 'string') return NaN;
    return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v.replace(' ', 'T')}Z`);
}

function toSignal(r: Row): SecuritySignal | null {
    const ts = parseTs(r.ts);
    const id = str(r.signal_id);
    if (!id || !Number.isFinite(ts)) return null;
    return {
        id,
        ts,
        rule: str(r.rule_name) ?? '알 수 없는 규칙',
        severity: (str(r.severity) ?? 'info').toLowerCase(),
        triage: str(r.triage),
        source: str(r.source),
    };
}

export async function getSecurity(): Promise<SecurityData> {
    const now = Date.now();
    const failures: string[] = [];
    const run = async <T>(label: string, sql: string, map: (rows: Row[]) => T): Promise<T | null> => {
        try {
            const res = await tableQuery({ inputs: { query: sql } });
            return map((res.data ?? []) as Row[]);
        } catch (err) {
            failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
            return null;
        }
    };
    const findings = (rows: Row[]) => rows.map(toFinding).filter((f): f is SecurityFinding => f !== null);

    const [counts, priority, config, signals] = await Promise.all([
        run('보안 발견 항목 집계', COUNTS_SQL, (rows) => rows.map(toCount)),
        run('치명·높음 목록', PRIORITY_SQL, findings),
        run('설정 오류·민감 데이터 목록', CONFIG_SQL, findings),
        run('SIEM 신호', SIGNALS_SQL, (rows) => rows.map(toSignal).filter((s): s is SecuritySignal => s !== null)),
    ]);

    return {
        generatedAt: now,
        siemFrom: now - SIEM_WINDOW_DAYS * 86_400_000,
        counts,
        priority,
        config,
        signals,
        signalsTruncated: (signals?.length ?? 0) >= SIGNALS_LIMIT,
        failures,
    };
}
