import { ENV, grouped, loadContext, m, RUM_BASE, scalars, sessions, timeseries, type Q } from './server/dd';
import { ARCH_EDGES, ARCH_NODES, HEALTHCHECK_RESOURCE, INFRA_HOST, PG_POLL_RESOURCE } from './shared/arch';
import { asRangeKey, type ArchData, type ArchStat, type Series, type Window } from './shared/types';

const e = `env:${ENV}`;
const h = `host:${INFRA_HOST}`;
const pg = `${e},!resource_name:${PG_POLL_RESOURCE}`;
// Docker healthchecks hit every service ~4/min; trace metrics count them even though their traces are sampled out.
const req = `${e},!resource_name:${HEALTHCHECK_RESOURCE}`;
const API_CALLS = `${RUM_BASE} @type:resource @resource.type:(fetch OR xhr)`;

type Groups = Record<string, number>;

export async function getArch(rangeKey: string): Promise<ArchData> {
    const ctx = await loadContext(asRangeKey(rangeKey));
    const w = ctx.range.window;
    const failures: string[] = [];
    const safe = async <T>(label: string, task: Promise<T>, fallback: T): Promise<T> => {
        try {
            return await task;
        } catch (err) {
            failures.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
            return fallback;
        }
    };
    const group = (label: string, q: Q, win: Window = w) => safe<Groups>(label, grouped(q, win, 30), {});
    const series = (label: string, query: string) => safe<Series[]>(label, timeseries({ s: m(query) }, w), []);

    const [hits, errs, p95, peerHits, peerErrs, peerP95, pgHits, pgErrs, pgP95, cpu, mem, rum, host, reqSeries, errSeries] = await Promise.all([
        group('서비스 요청', m(`sum:trace.express.request.hits{${req}} by {service}.as_count()`)),
        group('서비스 에러', m(`sum:trace.express.request.errors{${req}} by {service}.as_count()`)),
        group('서비스 p95', m(`p95:trace.express.request{${req}} by {service}`, 'avg')),
        group('서비스 간 호출', m(`sum:trace.http.request.hits{${e}} by {service,peer.service}.as_count()`)),
        group('서비스 간 에러', m(`sum:trace.http.request.errors{${e}} by {service,peer.service}.as_count()`)),
        group('서비스 간 p95', m(`p95:trace.http.request{${e}} by {service,peer.service}`, 'avg')),
        group('DB 쿼리', m(`sum:trace.pg.query.hits{${pg}} by {service}.as_count()`)),
        group('DB 에러', m(`sum:trace.pg.query.errors{${pg}} by {service}.as_count()`)),
        group('DB p95', m(`p95:trace.pg.query{${pg}} by {service}`, 'avg')),
        group('컨테이너 CPU', m(`avg:container.cpu.usage{${h}} by {container_name}`, 'avg')),
        group('컨테이너 메모리', m(`avg:container.memory.usage{${h}} by {container_name}`, 'avg')),
        safe(
            'RUM',
            scalars(
                {
                    sessions: sessions('@type:session'),
                    apiCalls: { kind: 'rum', query: API_CALLS, aggregation: 'count' },
                    apiErrors: { kind: 'rum', query: `${API_CALLS} -@resource.status_code:[200 TO 399]`, aggregation: 'count' },
                    apiP95: { kind: 'rum', query: API_CALLS, aggregation: 'pc95', metric: '@resource.duration' },
                    errors: { kind: 'rum', query: `${RUM_BASE} @type:error`, aggregation: 'count' },
                },
                w,
            ),
            { sessions: 0, apiCalls: 0, apiErrors: 0, apiP95: 0, errors: 0 },
        ),
        safe(
            '호스트',
            scalars(
                {
                    cpuUser: m(`avg:system.cpu.user{${h}}`, 'avg'),
                    cpuSystem: m(`avg:system.cpu.system{${h}}`, 'avg'),
                    usable: m(`avg:system.mem.pct_usable{${h}}`, 'avg'),
                    agentRunning: m(`avg:datadog.agent.running{${h}}`, 'avg'),
                    spans: m(`sum:datadog.trace_agent.receiver.spans_received{${h}}.as_count()`),
                },
                w,
            ),
            { cpuUser: 0, cpuSystem: 0, usable: 0, agentRunning: 0, spans: 0 },
        ),
        series('요청 추이', `sum:trace.express.request.hits{${req}} by {service}.as_count()`),
        series('에러 추이', `sum:trace.express.request.errors{${req}} by {service}.as_count()`),
    ]);

    const stat = (key: string, a: Groups, b: Groups, c: Groups): ArchStat => ({ requests: a[key] ?? 0, errors: b[key] ?? 0, p95: c[key] ?? 0 });

    const services: Record<string, ArchStat> = {};
    for (const n of Object.values(ARCH_NODES)) if (n.service) services[n.service] = stat(n.service, hits, errs, p95);

    const svc = (id: keyof typeof ARCH_NODES) => ARCH_NODES[id].service ?? '';
    const edges: Record<string, ArchStat> = {};
    for (const edge of ARCH_EDGES) {
        if (edge.kind === 'http') edges[edge.id] = stat(`${svc(edge.from)} / ${svc(edge.to)}`, peerHits, peerErrs, peerP95);
        else if (edge.kind === 'db' || edge.kind === 'control') edges[edge.id] = stat(svc(edge.from), pgHits, pgErrs, pgP95);
        else if (edge.kind === 'proxy') edges[edge.id] = services[svc(edge.to)];
    }
    edges['traffic-browser'] = { requests: rum.sessions, errors: 0, p95: 0 };
    edges['browser-web'] = { requests: rum.apiCalls, errors: rum.apiErrors, p95: rum.apiP95 / 1e9 };

    const containers: ArchData['containers'] = {};
    for (const name of new Set([...Object.keys(cpu), ...Object.keys(mem)])) {
        // container.cpu.usage is nanocores: 1e7 = 1% of one vCPU.
        containers[name] = { cpuPct: (cpu[name] ?? 0) / 1e7, memMb: (mem[name] ?? 0) / 1_048_576 };
    }

    return {
        range: ctx.range,
        windows: ctx.windows,
        now: ctx.now,
        services,
        edges,
        containers,
        rum,
        host: {
            cpuPct: host.cpuUser + host.cpuSystem,
            memPct: host.usable > 0 ? 100 * (1 - host.usable) : 0,
            agentRunning: host.agentRunning,
            spans: host.spans,
        },
        series: reqSeries,
        errorSeries: errSeries,
        failures,
    };
}
