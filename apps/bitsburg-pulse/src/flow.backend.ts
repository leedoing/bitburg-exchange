import { listLogsV2 } from '@datadog/action-catalog/dd/logs';
import { listRUMEvents } from '@datadog/action-catalog/dd/rum';

import { ENV, loadContext, RUM_BASE } from './server/dd';
import {
    asRangeKey,
    FLOW_STEPS,
    type FlowRow,
    type FlowSession,
    type FlowSessionsData,
    type FlowStep,
    type FlowStepState,
    type Level,
    type UserFlowData,
    type Window,
} from './shared/types';

const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

// ------------------------------------------------------------------ raw event shapes
type Ctx = {
    step?: string;
    api?: string;
    status?: number;
    reason?: string;
    kyc?: { reason?: string; flow?: string; wait_ms?: number };
    deposit?: { amount_krw?: number; wait_ms?: number };
    order?: { reason?: string; symbol?: string; amount_krw?: number; latency_ms?: number };
    client?: { platform?: string };
    cs?: { topic?: string };
};
type RumAttrs = {
    type?: string;
    session?: { id?: string };
    usr?: { id?: string; name?: string; tier?: string };
    view?: { name?: string; time_spent?: number };
    action?: { name?: string };
    error?: { message?: string };
    resource?: { method?: string; url_path?: string; status_code?: number; duration?: number };
    vital?: { name?: string; step_type?: string; failure_reason?: string; operation_key?: string };
    context?: Ctx;
    version?: string;
    _dd?: { trace_id?: string };
};
type RumRow = { attributes?: { timestamp?: string; tags?: string[]; attributes?: RumAttrs } };

async function rumEvents(query: string, w: Window, limit: number, sort: 'timestamp' | '-timestamp'): Promise<{ ts: number; a: RumAttrs; tags: string[] }[]> {
    const res = await listRUMEvents({ inputs: { filter_query: `${RUM_BASE} @session.type:user ${query}`, time: { from: iso(w.from), to: iso(w.to) }, sort, page_limit: limit } });
    return (((res as { data?: unknown[] }).data ?? []) as RumRow[]).map((r) => ({
        ts: Date.parse(r.attributes?.timestamp ?? '') || 0,
        a: r.attributes?.attributes ?? {},
        tags: r.attributes?.tags ?? [],
    }));
}

const versionOf = (a: RumAttrs, tags: string[]) => a.version ?? tags.find((t) => t.startsWith('version:'))?.slice('version:'.length) ?? '';

const asStep = (v: unknown): FlowStep | null => (FLOW_STEPS.includes(v as FlowStep) ? (v as FlowStep) : null);

/** RUM operation name → step. */
const OP_STEP: Record<string, FlowStep> = { signup: 'signup', kyc_verification: 'kyc', krw_deposit: 'deposit', place_order: 'trade' };
const OP_LABEL: Record<string, string> = { signup: '가입', kyc_verification: 'KYC', krw_deposit: '원화 입금', place_order: '주문' };

/** API path prefix → step (DATA_SPEC 3. 사용자 흐름). */
function pathStep(path: string): FlowStep | null {
    if (path.startsWith('/api/auth/signup')) return 'signup';
    if (path.startsWith('/api/kyc')) return 'kyc';
    if (path.startsWith('/api/wallet')) return 'deposit';
    if (path.startsWith('/api/orders')) return 'trade';
    return null;
}

const won = (n?: number) => (typeof n === 'number' ? `₩${n.toLocaleString('ko-KR')}` : '');
const sec = (ms?: number) => (typeof ms === 'number' ? `${(ms / 1000).toFixed(1)}초` : '');
const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(' · ');

const ISSUE_ACTIONS = ['kyc_failed', 'deposit_stuck', 'order_failed', 'cs_contact_opened'];
/** cs.topic → step. */
const CS_STEP: Record<string, FlowStep> = { kyc: 'kyc', deposit: 'deposit', order: 'trade' };
const CS_LABEL: Record<string, string> = { kyc: 'KYC', deposit: '입금', order: '주문' };

/** The problem an event represents, or null when it is not one. */
function issueOf(a: RumAttrs): { step: FlowStep | null; label: string } | null {
    const c = a.context ?? {};
    if (a.type === 'action') {
        const name = a.action?.name ?? '';
        if (name === 'kyc_failed') return { step: 'kyc', label: `KYC 실패 · ${c.kyc?.reason ?? '?'}` };
        if (name === 'deposit_stuck') return { step: 'deposit', label: '입금 60초+ 대기 (에러 없음)' };
        if (name === 'order_failed') return { step: 'trade', label: `주문 실패 · ${c.order?.reason ?? '?'}` };
        if (name === 'cs_contact_opened') {
            const topic = c.cs?.topic ?? '';
            return { step: CS_STEP[topic] ?? null, label: `고객센터 문의 · ${CS_LABEL[topic] ?? (topic || '기타')}` };
        }
        return null;
    }
    if (a.type === 'error') return { step: asStep(c.step), label: c.status ? `API 에러 · HTTP ${c.status}` : 'JS 에러' };
    if (a.type === 'vital' && a.vital?.failure_reason) {
        const op = a.vital.name ?? '';
        if (op !== 'signup') return null; // other operation failures duplicate the *_failed / deposit_stuck actions
        return { step: 'signup', label: `가입 중단 · ${a.vital.failure_reason}` };
    }
    return null;
}

function sessionOf(ts: number, a: RumAttrs, tags: string[]): FlowSession {
    return {
        sessionId: a.session?.id ?? '',
        usrId: a.usr?.id ?? null,
        usrName: a.usr?.name ?? null,
        tier: a.usr?.tier ?? null,
        version: versionOf(a, tags),
        platform: a.context?.client?.platform ?? '',
        ts,
        issues: [],
    };
}

// ------------------------------------------------------------------ session lists
export async function getFlowSessions(rangeKey: string): Promise<FlowSessionsData> {
    const ctx = await loadContext(asRangeKey(rangeKey, '1h'));
    const w = ctx.range.window;
    const [problems, done] = await Promise.all([
        rumEvents(
            `@session.has_replay:true (@type:error OR (@type:action @action.name:(${ISSUE_ACTIONS.join(' OR ')})) OR (@type:vital @vital.name:signup @vital.failure_reason:*))`,
            w,
            300,
            '-timestamp',
        ),
        rumEvents('@session.has_replay:true @type:action @action.name:deposit_completed', w, 20, '-timestamp'),
    ]);
    const all = new Map<string, FlowSession>();
    for (const { ts, a, tags } of problems) {
        const id = a.session?.id;
        const issue = issueOf(a);
        if (!id || !issue) continue;
        let s = all.get(id);
        if (!s) {
            s = sessionOf(ts, a, tags);
            all.set(id, s);
        }
        s.usrId ??= a.usr?.id ?? null;
        s.usrName ??= a.usr?.name ?? null;
        if (!s.issues.some((i) => i.label === issue.label)) s.issues.push(issue);
    }
    // Signup abandonment is common and anonymous; keep a few, but list KYC/deposit/order problems and errors first.
    const signupOnly = (s: FlowSession) => s.issues.every((i) => i.step === 'signup' && !i.label.startsWith('API'));
    const ranked = [...all.values()];
    const stuck = [...ranked.filter((s) => !signupOnly(s)).slice(0, 9), ...ranked.filter(signupOnly).slice(0, 3)];
    const completed: FlowSession[] = [];
    for (const { ts, a, tags } of done) {
        const id = a.session?.id;
        if (!id || all.has(id) || completed.some((c) => c.sessionId === id)) continue;
        completed.push(sessionOf(ts, a, tags));
        if (completed.length >= 4) break;
    }
    return { range: ctx.range, stuck, completed };
}

// ------------------------------------------------------------------ one session, every layer
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const USR_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** 128-bit hex or 64-bit decimal trace id → 64-bit decimal (the form RUM resources carry). */
function traceKey(v: unknown): string | null {
    if (typeof v === 'number') return BigInt(Math.trunc(v)).toString();
    if (typeof v !== 'string' || !v) return null;
    if (/^\d+$/.test(v)) return v;
    if (/^[0-9a-f]{32}$/i.test(v)) return BigInt(`0x${v.slice(16)}`).toString();
    if (/^[0-9a-f]{16}$/i.test(v)) return BigInt(`0x${v}`).toString();
    return null;
}

function rumRow(ts: number, a: RumAttrs): FlowRow | null {
    const c = a.context ?? {};
    const base = { ts, service: 'bitsburg-web', traceId: null as string | null };
    switch (a.type) {
        case 'view': {
            const name = a.view?.name ?? '';
            const step = asStep(name);
            const spent = a.view?.time_spent ? `${(a.view.time_spent / 1e9).toFixed(1)}초 머묾` : '';
            return { ...base, layer: 'view', step, title: `화면 ${name}`, detail: spent, level: 'info' };
        }
        case 'action': {
            const name = a.action?.name ?? '';
            const level: Level | 'info' = ISSUE_ACTIONS.includes(name)
                ? name === 'deposit_stuck' || name === 'cs_contact_opened'
                    ? 'warn'
                    : 'bad'
                : /_(completed|approved|filled)$/.test(name)
                  ? 'ok'
                  : 'info';
            const detail = join(
                c.cs?.topic && `문의 주제 ${CS_LABEL[c.cs.topic] ?? c.cs.topic}`,
                c.kyc?.reason && `사유 ${c.kyc.reason}`,
                c.kyc?.flow && `flow ${c.kyc.flow}`,
                c.kyc?.wait_ms !== undefined && `대기 ${sec(c.kyc.wait_ms)}`,
                won(c.deposit?.amount_krw),
                c.deposit?.wait_ms !== undefined && `대기 ${sec(c.deposit.wait_ms)}`,
                c.order?.symbol && `${c.order.symbol} ${won(c.order.amount_krw)}`,
                c.order?.reason && `사유 ${c.order.reason}`,
            );
            return { ...base, layer: 'action', step: asStep(c.step) ?? CS_STEP[c.cs?.topic ?? ''] ?? null, title: name, detail, level };
        }
        case 'vital': {
            const v = a.vital ?? {};
            const name = v.name ?? '';
            if (!OP_STEP[name]) return null;
            const ended = v.step_type === 'end';
            const failed = ended && Boolean(v.failure_reason);
            const state = !ended ? '시작' : failed ? `실패 (${v.failure_reason}${c.reason && c.reason !== v.failure_reason ? ` · ${c.reason}` : ''})` : '성공';
            return {
                ...base,
                layer: 'operation',
                step: OP_STEP[name],
                title: `operation ${name} ${state}`,
                detail: join(OP_LABEL[name] && `${OP_LABEL[name]} 시도`, v.operation_key && `key ${v.operation_key}`),
                level: failed ? 'bad' : ended ? 'ok' : 'info',
            };
        }
        case 'resource': {
            const r = a.resource ?? {};
            const path = r.url_path ?? '';
            const status = r.status_code ?? 0;
            return {
                ...base,
                layer: 'api',
                step: pathStep(path),
                title: `${r.method ?? 'GET'} ${path}`,
                detail: join(status ? `HTTP ${status}` : '응답 없음', r.duration !== undefined && `${Math.round(r.duration / 1e6)}ms`),
                level: status === 0 || status >= 500 ? 'bad' : status >= 400 ? 'warn' : 'info',
                traceId: traceKey(a._dd?.trace_id),
            };
        }
        case 'error':
            return {
                ...base,
                layer: 'error',
                step: asStep(c.step),
                title: a.error?.message ?? 'error',
                detail: join(c.api && `api ${c.api}`, c.status !== undefined && `HTTP ${c.status}`, c.step && `step ${c.step}`),
                level: 'bad',
            };
        default:
            return null;
    }
}

/** `trace_id` is the reserved attribute the trace remapper fills from `dd.trace_id`; it is no longer under `attributes.dd`. */
type LogRow = { attributes?: { timestamp?: string; message?: string; service?: string; status?: string; trace_id?: string; attributes?: Record<string, unknown> } };

function logRow(r: LogRow): FlowRow {
    const at = r.attributes ?? {};
    const attrs = at.attributes ?? {};
    const dd = (attrs.dd ?? {}) as { trace_id?: unknown };
    const status = (at.status ?? '').toLowerCase();
    const level: Level | 'info' = /^(error|critical|alert|emergency)$/.test(status) ? 'bad' : /^warn/.test(status) ? 'warn' : 'info';
    return {
        ts: Date.parse(at.timestamp ?? '') || 0,
        layer: 'log',
        step: asStep(attrs.step),
        title: at.message ?? '',
        detail: status,
        level,
        service: at.service ?? '',
        traceId: traceKey(at.trace_id ?? dd.trace_id ?? attrs.trace_id),
    };
}

/** Per-step outcome: the last decisive event of each step wins, so a retry that succeeded shows as done. */
function stepStates(rows: FlowRow[]): UserFlowData['steps'] {
    const out = new Map<FlowStep, { state: FlowStepState; note: string }>(FLOW_STEPS.map((s) => [s, { state: 'none', note: '' }]));
    const set = (step: FlowStep, state: FlowStepState, note: string) => out.set(step, { state, note });
    for (const r of rows) {
        if (r.layer !== 'action') continue;
        const reason = /사유 (\w+)/.exec(r.detail)?.[1] ?? '';
        switch (r.title) {
            case 'signup_started':
                if (out.get('signup')?.state === 'none') set('signup', 'pending', '가입 화면 입력 중');
                break;
            case 'signup_completed':
                set('signup', 'done', '가입 완료');
                break;
            case 'kyc_submitted':
                set('kyc', 'pending', '심사 대기');
                break;
            case 'kyc_approved':
                set('kyc', 'done', /대기 [\d.]+초/.exec(r.detail)?.[0] ?? '승인');
                break;
            case 'kyc_failed':
                set('kyc', 'fail', reason || '실패');
                break;
            case 'deposit_requested':
                set('deposit', 'pending', '입금 확인 대기');
                break;
            case 'deposit_completed':
                set('deposit', 'done', /대기 [\d.]+초/.exec(r.detail)?.[0] ?? '완료');
                break;
            case 'deposit_stuck':
                set('deposit', 'stuck', '60초 넘게 pending · 에러 없음');
                break;
            case 'order_placed':
                if (out.get('trade')?.state !== 'done') set('trade', 'pending', '체결 대기');
                break;
            case 'order_filled':
                set('trade', 'done', '체결');
                break;
            case 'order_failed':
                set('trade', 'fail', reason || '실패');
                break;
        }
    }
    for (const r of rows) {
        if (r.layer === 'operation' && r.step === 'signup' && r.level === 'bad' && out.get('signup')?.state !== 'done') set('signup', 'fail', '가입 중단');
    }
    return FLOW_STEPS.map((step) => ({ step, ...out.get(step)! }));
}

/** `key` is a RUM session id or a usr.id (the latest session of that user in the range is used). */
export async function getUserFlow(rangeKey: string, key: string): Promise<UserFlowData> {
    const ctx = await loadContext(asRangeKey(rangeKey, '1h'));
    const w = ctx.range.window;
    const empty: UserFlowData = {
        range: ctx.range,
        found: false,
        sessionId: '',
        usrId: null,
        usrName: null,
        tier: null,
        version: '',
        platform: '',
        window: w,
        steps: FLOW_STEPS.map((step) => ({ step, state: 'none', note: '' })),
        rows: [],
        counts: { rum: 0, logs: 0, traces: 0, errors: 0 },
    };
    const k = (key ?? '').trim();
    let sessionId = SESSION_RE.test(k) ? k : '';
    // Sessions can start before the selected range; look back a little so the whole journey is included.
    const search: Window = { from: w.from - 2 * 60 * MIN, to: ctx.now };
    if (!sessionId && USR_RE.test(k)) {
        const latest = await rumEvents(`@usr.id:${k} @type:view`, search, 1, '-timestamp');
        sessionId = latest[0]?.a.session?.id ?? '';
    }
    if (!sessionId) return empty;

    const events = await rumEvents(
        `@session.id:${sessionId} (@type:view OR (@type:action @action.type:custom) OR @type:error OR @type:vital OR (@type:resource @resource.type:(fetch OR xhr)))`,
        search,
        1000,
        'timestamp',
    );
    if (!events.length) return { ...empty, sessionId };
    events.sort((a, b) => a.ts - b.ts);

    const rumRows = events.map((e) => rumRow(e.ts, e.a)).filter((r): r is FlowRow => r !== null);
    const who = events.find((e) => e.a.usr?.id)?.a ?? events[0].a;
    const usrId = who.usr?.id ?? null;
    const first = events[0];
    const span: Window = { from: first.ts - MIN, to: Math.min(ctx.now, events[events.length - 1].ts + 3 * MIN) };

    // Server logs join on usr.id (once the user is known) or on the trace ids the browser sent with each API call.
    const traceIds = [...new Set(rumRows.map((r) => r.traceId).filter((t): t is string => Boolean(t)))];
    const clauses = [usrId && USR_RE.test(usrId) ? `@usr.id:${usrId}` : '', traceIds.length ? `trace_id:(${traceIds.slice(-40).join(' OR ')})` : ''].filter(Boolean);
    let logRows: FlowRow[] = [];
    if (clauses.length) {
        const res = await listLogsV2({
            inputs: { query: `env:${ENV} (${clauses.join(' OR ')})`, time_range: { from: iso(span.from), to: iso(span.to) }, sort: 'timestamp', limit: 300 },
        } as Parameters<typeof listLogsV2>[0]);
        logRows = (((res as { data?: unknown[] }).data ?? []) as LogRow[]).map(logRow);
    }

    // A server log never sorts above the browser call that caused it (the browser stamps resources at request start).
    const callTs = new Map(rumRows.filter((r) => r.layer === 'api' && r.traceId).map((r) => [r.traceId!, r.ts]));
    const order = (r: FlowRow) => (r.layer === 'log' && r.traceId && callTs.has(r.traceId) ? Math.max(r.ts, callTs.get(r.traceId)! + 1) : r.ts);
    const rows = [...rumRows, ...logRows].sort((a, b) => order(a) - order(b) || (a.layer === 'log' ? 1 : 0) - (b.layer === 'log' ? 1 : 0));
    return {
        range: ctx.range,
        found: true,
        sessionId,
        usrId,
        usrName: who.usr?.name ?? null,
        tier: who.usr?.tier ?? null,
        version: versionOf(first.a, first.tags),
        platform: first.a.context?.client?.platform ?? '',
        window: span,
        steps: stepStates(rumRows),
        rows,
        counts: {
            rum: rumRows.length,
            logs: logRows.length,
            traces: new Set(rows.map((r) => r.traceId).filter(Boolean)).size,
            errors: rows.filter((r) => r.level === 'bad').length,
        },
    };
}
