import { ARCH_EDGES, ARCH_NODES, EDGE_P95, FAULT_PATH, type ArchEdgeDef, type ArchNodeDef, type ArchNodeId } from '../shared/arch';
import { FAULT_LABEL, FAULTS, type AdminState, type ArchData, type ArchStat, type FaultName, type Level } from '../shared/types';
import { pct, secs } from './format';

export type ActiveFault = {
    name: FaultName;
    label: string;
    effect: string;
    target: ArchNodeId;
    /** Fault-on Datadog Event time; null when the event is outside the loaded windows. */
    start: number | null;
    end: number | null;
    remainingSec: number | null;
    intensity: number | null;
};

export type NodeView = {
    def: ArchNodeDef;
    level: Level;
    reasons: string[];
    stat: ArchStat | null;
    rpm: number | null;
    container: { cpuPct: number; memMb: number } | null;
    fault: ActiveFault | null;
};

export type EdgeView = {
    def: ArchEdgeDef;
    stat: ArchStat | null;
    rpm: number;
    level: Level;
    reasons: string[];
    faults: FaultName[];
};

export type Situation = { level: Level; title: string; detail: string; node?: ArchNodeId };

export type ArchModel = {
    /** Window ends within 2 minutes of now: faults come from the admin switches rather than past events. */
    live: boolean;
    minutes: number;
    nodes: Record<ArchNodeId, NodeView>;
    edges: EdgeView[];
    faults: ActiveFault[];
    situations: Situation[];
    overall: Level;
};

const LEVEL_RANK: Record<Level, number> = { idle: 0, ok: 1, warn: 2, bad: 3 };

export const LEVEL_COLOR: Record<Level, string> = { ok: 'var(--ok)', warn: 'var(--warn)', bad: 'var(--bad)', idle: 'var(--idle)' };

export const perMin = (rpm: number) => (rpm >= 10 ? `${Math.round(rpm).toLocaleString('ko-KR')}/분` : `${rpm.toFixed(1)}/분`);

export const worstLevel = (levels: Level[]): Level => levels.reduce<Level>((a, b) => (LEVEL_RANK[b] > LEVEL_RANK[a] ? b : a), 'idle');

const LIVE_SLACK_MS = 2 * 60_000;
const CPU_WARN_PCT = 90;

export const errRate = (s: ArchStat | null) => (s && s.requests > 0 ? s.errors / s.requests : null);

function judge(stat: ArchStat | null, [warn, bad]: [number, number]): { level: Level; reasons: string[] } {
    if (!stat || stat.requests <= 0) return { level: 'idle', reasons: [] };
    const reasons: string[] = [];
    let level: Level = 'ok';
    const raise = (l: Level, why: string) => {
        if (LEVEL_RANK[l] > LEVEL_RANK[level]) level = l;
        reasons.push(why);
    };
    const er = stat.errors / stat.requests;
    if (er >= 0.05) raise('bad', `에러율 ${pct(er * 100)}`);
    else if (er >= 0.01) raise('warn', `에러율 ${pct(er * 100)}`);
    if (stat.p95 >= bad) raise('bad', `p95 ${secs(stat.p95)} (장애 기준 ${bad}초)`);
    else if (stat.p95 >= warn) raise('warn', `p95 ${secs(stat.p95)} (주의 기준 ${warn}초)`);
    return { level, reasons };
}

function sum(stats: (ArchStat | undefined)[], p95From?: ArchStat): ArchStat | null {
    const list = stats.filter((s): s is ArchStat => s !== undefined);
    if (!list.length) return null;
    return {
        requests: list.reduce((n, s) => n + s.requests, 0),
        errors: list.reduce((n, s) => n + s.errors, 0),
        p95: p95From?.p95 ?? Math.max(...list.map((s) => s.p95)),
    };
}

function faultsFor(d: ArchData, admin: AdminState | undefined, live: boolean): ActiveFault[] {
    const w = d.range.window;
    const windows = d.windows.filter((f) => f.kind === 'fault' && (FAULTS as readonly string[]).includes(f.name));
    const latest = (name: string) => windows.filter((f) => f.name === name).sort((a, b) => b.start - a.start)[0];
    const make = (name: FaultName, extra: Partial<ActiveFault>): ActiveFault => ({
        name,
        label: FAULT_LABEL[name],
        effect: FAULT_PATH[name].effect,
        target: FAULT_PATH[name].target,
        start: latest(name)?.start ?? null,
        end: null,
        remainingSec: null,
        intensity: null,
        ...extra,
    });
    if (!live) {
        return windows
            .filter((f) => f.start < w.to && (f.end ?? d.now) > w.from)
            .map((f) => make(f.name as FaultName, { start: f.start, end: f.end }));
    }
    if (admin?.ok) {
        return admin.faults
            .filter((f) => f.enabled && (FAULTS as readonly string[]).includes(f.name))
            .map((f) => {
                const open = windows.find((x) => x.name === f.name && x.end === null);
                return make(f.name as FaultName, { start: open?.start ?? latest(f.name)?.start ?? null, remainingSec: f.remainingSec, intensity: f.intensity });
            });
    }
    // Admin unreachable: fall back to fault-on events without a matching fault-off.
    return windows.filter((f) => f.end === null).map((f) => make(f.name as FaultName, { start: f.start }));
}

export function buildArchModel(d: ArchData, admin: AdminState | undefined): ArchModel {
    const w = d.range.window;
    const live = d.now - w.to < LIVE_SLACK_MS;
    const minutes = Math.max(1, (w.to - w.from) / 60_000);
    const faults = faultsFor(d, admin, live);
    const svc = (id: ArchNodeId) => (ARCH_NODES[id].service ? d.services[ARCH_NODES[id].service as string] : undefined);

    const edges: EdgeView[] = ARCH_EDGES.map((def) => {
        const stat = d.edges[def.id] ?? null;
        // Sessions and fault-switch writes have no latency or error budget; they only show presence.
        const presenceOnly = def.id === 'traffic-browser' || def.kind === 'control';
        const j = presenceOnly ? { level: ((stat?.requests ?? 0) > 0 ? 'ok' : 'idle') as Level, reasons: [] } : judge(stat, EDGE_P95[def.id]);
        return {
            def,
            stat,
            rpm: (stat?.requests ?? 0) / minutes,
            level: j.level,
            reasons: j.reasons,
            faults: faults.filter((f) => FAULT_PATH[f.name].edges.includes(def.id)).map((f) => f.name),
        };
    });
    const edge = (id: string) => d.edges[id];

    const nodeStat: Partial<Record<ArchNodeId, ArchStat | null>> = {
        browser: edge('browser-web') ?? null,
        web: sum([svc('gateway'), svc('admin')], svc('gateway')),
        postgres: sum(ARCH_EDGES.filter((e) => e.kind === 'db').map((e) => edge(e.id))),
    };

    const nodes = {} as Record<ArchNodeId, NodeView>;
    for (const def of Object.values(ARCH_NODES)) {
        const stat = def.id in nodeStat ? (nodeStat[def.id] ?? null) : (svc(def.id) ?? null);
        const container = def.container ? (d.containers[def.container] ?? null) : null;
        let { level, reasons } = judge(stat, def.p95);
        if (def.id === 'traffic') level = d.rum.sessions > 0 || container ? 'ok' : 'idle';
        if (def.id === 'pulse') level = container ? 'ok' : 'idle';
        if (def.id === 'agent') {
            level = d.host.agentRunning > 0 ? 'ok' : 'idle';
            if (level === 'idle') reasons = ['datadog.agent.running 지표 없음'];
        }
        if (def.id === 'browser' && d.rum.errors > 0 && level !== 'idle') reasons = [...reasons, `RUM 에러 ${Math.round(d.rum.errors)}건`];
        if (container && container.cpuPct >= CPU_WARN_PCT) {
            if (LEVEL_RANK.warn > LEVEL_RANK[level]) level = 'warn';
            reasons = [...reasons, `CPU ${Math.round(container.cpuPct)}% (vCPU 1개 기준)`];
        }
        const fault = faults.find((f) => f.target === def.id) ?? null;
        if (fault && live && LEVEL_RANK[level] < LEVEL_RANK.warn) {
            level = 'warn';
            reasons = [...reasons, '장애 스위치 켜짐 · 지표 반영 대기'];
        }
        nodes[def.id] = { def, level, reasons, stat, rpm: stat ? stat.requests / minutes : null, container, fault };
    }

    const situations: Situation[] = [];
    for (const f of faults) {
        situations.push({
            level: 'bad',
            title: `${live ? '장애 주입 중' : '이 구간의 장애'} · ${f.label}`,
            detail: f.effect,
            node: f.target,
        });
    }
    for (const n of Object.values(nodes)) {
        if (n.level === 'bad' || n.level === 'warn') situations.push({ level: n.level, title: n.def.label, detail: n.reasons.join(' · '), node: n.def.id });
    }
    if (d.failures.length) situations.push({ level: 'warn', title: '일부 지표 조회 실패', detail: d.failures.join(' / ') });
    situations.sort((a, b) => LEVEL_RANK[b.level] - LEVEL_RANK[a.level]);
    const overall = worstLevel(situations.length ? situations.map((s) => s.level) : Object.values(nodes).map((n) => n.level));
    if (!situations.length) situations.push({ level: overall, title: overall === 'ok' ? '모든 구간 정상' : '데이터 없음', detail: '에러율 1% · p95 주의 기준을 넘는 구간이 없습니다.' });

    return { live, minutes, nodes, edges, faults, situations, overall };
}

/** Clicked node plus everything upstream (who calls it) and downstream (what it calls). */
export function focusOf(id: ArchNodeId): { nodes: Set<ArchNodeId>; edges: Set<string> } {
    const nodes = new Set<ArchNodeId>([id]);
    const edges = new Set<string>();
    const walk = (start: ArchNodeId, dir: 'up' | 'down') => {
        const queue = [start];
        const seen = new Set<ArchNodeId>([start]);
        while (queue.length) {
            const cur = queue.shift() as ArchNodeId;
            for (const e of ARCH_EDGES) {
                const next = dir === 'up' ? (e.to === cur ? e.from : null) : e.from === cur ? e.to : null;
                if (!next) continue;
                edges.add(e.id);
                nodes.add(next);
                if (!seen.has(next)) {
                    seen.add(next);
                    queue.push(next);
                }
            }
        }
    };
    walk(id, 'up');
    walk(id, 'down');
    return { nodes, edges };
}

export function faultFocus(faults: ActiveFault[]): { nodes: Set<ArchNodeId>; edges: Set<string> } {
    const nodes = new Set<ArchNodeId>();
    const edges = new Set<string>();
    for (const f of faults) {
        for (const id of FAULT_PATH[f.name].edges) {
            edges.add(id);
            const e = ARCH_EDGES.find((x) => x.id === id);
            if (e) {
                nodes.add(e.from);
                nodes.add(e.to);
            }
        }
    }
    return { nodes, edges };
}
