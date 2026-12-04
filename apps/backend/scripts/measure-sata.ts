/**
 * SATA — response-time measurements RT1 to RT6 (API side) on the synthetic cohort.
 * Needs: npm run sata:cohort -- --confirm --open 0.5 --students 1800
 * Usage: npm run sata:measure
 *
 * Saves existing grades again with the same score, reassesses «SIN Actual» and trains a
 * model version (not activated). Restores risk_enabled at the end.
 */
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { app } from "../src/app";
import { env } from "../src/config/env";
import { assessmentService } from "../src/modules/early-warning/assessment/assessment.service";
import { prisma } from "../src/shared/prisma.client";

const quantile = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.ceil(q * v.length) - 1)];
const stats = (v: number[]) => ({ n: v.length, p50: +quantile(v, 0.5).toFixed(1), p95: +quantile(v, 0.95).toFixed(1), max: +Math.max(...v).toFixed(1) });
async function timed<T>(action: () => Promise<T>): Promise<[number, T]> {
  const t = performance.now();
  const result = await action();
  return [performance.now() - t, result];
}

async function main() {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  const period = await prisma.academicPeriod.findFirstOrThrow({ where: { name: "SIN Actual" } });
  const settings = await prisma.systemSettings.findFirstOrThrow();
  const setEnabled = (riskEnabled: boolean) => prisma.systemSettings.update({ where: { id: settings.id }, data: { riskEnabled } });
  const token = async (role: string) => {
    const u = await prisma.user.findFirstOrThrow({ where: { userType: role as "ADMIN", isActive: true, deletedAt: null }, orderBy: { createdAt: "asc" } });
    return jwt.sign({ sub: u.id, email: u.email, roles: [role], userType: role }, env.JWT_SECRET);
  };
  const admin = await token("ADMIN");
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${admin}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    const json = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return json as any;
  };

  try {
    await setEnabled(true);
    const enrollments = await prisma.enrollmentSubject.findMany({
      where: { status: "ENROLLED", group: { academicPeriodId: period.id } }, take: 1100,
      select: { groupId: true, enrollment: { select: { studentId: true } } },
    });
    for (const e of enrollments.slice(0, 100)) await assessmentService.assessEnrollment(e.enrollment.studentId, e.groupId);
    const rt1: number[] = [];
    for (const e of enrollments.slice(100)) rt1.push((await timed(() => assessmentService.assessEnrollment(e.enrollment.studentId, e.groupId)))[0]);
    console.log("RT1 one assessment, ms (target p95 <= 50):", stats(rt1));

    const grades = await prisma.grade.findMany({ where: { evaluation: { group: { academicPeriodId: period.id } } }, take: 500, select: { studentId: true, evaluationId: true, score: true } });
    const save = async () => {
      const times: number[] = [];
      for (const g of grades) times.push((await timed(() => call("POST", "/grades", { ...g, score: Number(g.score) })))[0]);
      await assessmentService.drain();
      return times;
    };
    await setEnabled(false);
    await save(); // warm-up
    const off = stats(await save());
    await setEnabled(true);
    const on = stats(await save());
    console.log("RT2 POST /grades, ms: off", off, "on", on, `p95 difference ${(on.p95 - off.p95).toFixed(1)} (target <= 100)`);

    const job = await call("POST", "/early-warning/reassess", { academicPeriodId: period.id });
    const during: number[] = [];
    let state = job;
    while (state.status === "RUNNING") {
      during.push((await timed(() => call("GET", "/early-warning/alerts?status=ACTIVE")))[0]);
      await new Promise((r) => setTimeout(r, 100));
      state = await call("GET", `/early-warning/reassess/${job.id}`);
    }
    console.log(`RT4 reassessment of ${state.total} enrollments: ${(state.durationMs / 1000).toFixed(1)} s (target 5000 in < 120 s)`, state.summary, "GET /alerts meanwhile, ms (target max <= 1000):", stats(during));

    const active = (await call("GET", "/early-warning/alerts?status=ACTIVE&pageSize=100"));
    const groups = await prisma.group.findMany({ where: { academicPeriodId: period.id }, select: { id: true } });
    const measure = async (path: (i: number) => string) => {
      const times: number[] = [];
      for (let i = 0; i < 200; i++) times.push((await timed(() => call("GET", path(i))))[0]);
      return stats(times);
    };
    console.log(`RT5 queries with ${active.total} active alerts, API time in ms (target p95 <= 1000 including paint):`, {
      inbox: await measure(() => "/early-warning/alerts?status=ACTIVE"),
      detail: await measure((i) => `/early-warning/alerts/${active.items[i % active.items.length].id}`),
      group: await measure((i) => `/early-warning/groups/${groups[i % groups.length].id}/risk`),
    });

    const closed = await prisma.academicPeriod.findMany({ where: { name: { startsWith: "SIN " }, status: "CLOSED" }, orderBy: { startDate: "asc" } });
    const lag: number[] = [];
    let last = performance.now();
    const ticker = setInterval(() => { const now = performance.now(); lag.push(now - last - 20); last = now; }, 20);
    const model = await call("POST", "/early-warning/models/train", { trainingPeriodIds: closed.slice(0, -1).map((p) => p.id), testPeriodId: closed[closed.length - 1].id });
    clearInterval(ticker);
    const m = model.metrics;
    console.log(`RT6 training v${model.version}: ${(m.durationMs / 1000).toFixed(1)} s (target <= 120), ${m.trainingRows} rows; longest event-loop block ${Math.max(...lag).toFixed(0)} ms`);
    console.log("CI (holdout, cut 50):", JSON.stringify({ ...m.cuts[50], careers: m.careers, gap: m.falseNegativeGap, firstHigh: m.medianFirstHighPct }), "gate", model.gate);

    const empty = await prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM risk_assessments WHERE jsonb_array_length(factors) = 0`;
    console.log("OC1 assessments without factors (target 0):", Number(empty[0].n));
  } finally {
    await setEnabled(settings.riskEnabled);
    server.close();
  }
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect().then(() => process.exit()));
