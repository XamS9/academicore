import { expect, test, type Browser, type Page } from "@playwright/test";
import { creds, login } from "./helpers/auth";

/**
 * SATA main flow: grade → alert → intervention → close, through the screens.
 * It creates its own period, group and student, so it can run again on the same database.
 * Screenshots are attached to the report instead of compared: they contain dates.
 */

async function session(browser: Browser, who: keyof typeof creds, landing?: string): Promise<{ page: Page; api: string }> {
  const page = await (await browser.newContext()).newPage();
  const request = page.waitForRequest("**/auth/login");
  await login(page, creds[who].email, creds[who].password, landing);
  return { page, api: (await request).url().replace("/auth/login", "") };
}

async function call<T = { id: string }>(s: { page: Page; api: string }, method: string, path: string, body?: unknown): Promise<T> {
  const token = await s.page.evaluate(() => localStorage.getItem("access_token"));
  const r = await s.page.request.fetch(s.api + path, { method, headers: { Authorization: `Bearer ${token}` }, data: body });
  expect(r.ok(), `${method} ${path}: ${r.status()} ${await r.text()}`).toBe(true);
  return r.json();
}

async function attach(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot({ fullPage: true }), contentType: "image/png" });
}

test("SATA · grade → alert → intervention → close", async ({ browser }) => {
  test.setTimeout(180_000);
  const tag = Date.now().toString(36);
  const studentName = `Prueba ${tag}`;
  const admin = await session(browser, "admin");

  // ── Setup through the API ──
  type Named = { id: string; code: string };
  const career = (await call<Named[]>(admin, "GET", "/careers")).find((c) => c.code === "ISC")!;
  const subject = (await call<Named[]>(admin, "GET", "/subjects")).find((s) => s.code === "ETH101")!;
  const type = (await call<Named[]>(admin, "GET", "/evaluation-types"))[0];
  const email = `sata.${tag}@academicore.test`;
  const user = await call(admin, "POST", "/users", { userType: "STUDENT", firstName: "Estudiante", lastName: studentName, email, password: "student123", careerId: career.id });
  const student = await call(admin, "GET", `/students/by-user/${user.id}`);
  const year = new Date().getFullYear();
  const period = await call(admin, "POST", "/academic-periods", { name: `E2E ${tag}`, startDate: `${year}-01-01`, endDate: `${year + 1}-12-31`, enrollmentOpen: true });

  const teacher = await session(browser, "teacher");
  const teacherUser = await teacher.page.evaluate(() => JSON.parse(localStorage.getItem("academicore_user")!).id as string);
  const teacherRow = await call(teacher, "GET", `/teachers/by-user/${teacherUser}`);
  const group = await call(admin, "POST", "/groups", { subjectId: subject.id, academicPeriodId: period.id, teacherId: teacherRow.id, maxStudents: 30 });
  for (const name of ["Parcial", "Final"]) {
    await call(admin, "POST", "/evaluations", { groupId: group.id, evaluationTypeId: type.id, name, weight: 50, maxScore: 100 });
  }
  await call(admin, "POST", "/enrollments/enroll", { studentId: student.id, groupId: group.id, periodId: period.id });

  // ── 1.0: the teacher saves a low grade ──
  await teacher.page.goto(`/mis-grupos/${group.id}`);
  await teacher.page.getByRole("tab", { name: "Calificaciones" }).click();
  const scores = teacher.page.locator("tbody tr").first().locator("input");
  await scores.first().fill("120");
  await teacher.page.getByRole("button", { name: "Guardar Todo" }).click();
  await expect(teacher.page.getByText(/supera la puntuación máxima/)).toBeVisible();
  await scores.first().fill("12");
  const coordinator = await session(browser, "coordinator", "**/alertas-riesgo");
  await teacher.page.getByRole("button", { name: "Guardar Todo" }).click();
  await expect(teacher.page.getByText("Calificaciones guardadas")).toBeVisible();
  const savedAt = Date.now();

  // ── P-02: RT3, visible within 5 s ──
  const c = coordinator.page;
  const row = c.getByRole("row", { name: new RegExp(studentName) });
  await expect(async () => {
    await c.goto("/alertas-riesgo");
    await c.getByLabel("Buscar por matrícula o nombre").fill(studentName);
    await expect(row).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 10_000 });
  const visibleAfter = Date.now() - savedAt;
  test.info().annotations.push({ type: "RT3", description: `${visibleAfter} ms` });
  console.log(`RT3 alert visible after ${visibleAfter} ms`);
  expect(visibleAfter).toBeLessThan(5_000);
  await expect(row).toContainText("ALTO");
  await attach(c, "P-02");

  // ── P-01: the teacher reaches it from the bell ──
  await teacher.page.reload();
  await teacher.page.getByRole("banner").getByRole("button").first().click();
  await teacher.page.getByText(new RegExp(studentName)).first().click();
  await expect(teacher.page).toHaveURL(new RegExp(`/mis-grupos/${group.id}\\?tab=riesgo`));
  await expect(teacher.page.getByRole("row", { name: new RegExp(studentName) })).toContainText("No alcanza la nota mínima con lo que falta");
  await attach(teacher.page, "P-01");

  // ── P-03, P-04 and P-05 ──
  await row.getByRole("button").click();
  await expect(c.getByText("Por qué")).toBeVisible();
  await c.getByRole("button", { name: "Asignarme" }).click();
  await expect(c.getByText("La alerta quedó a su cargo.")).toBeVisible();
  await c.getByRole("button", { name: "Registrar intervención" }).click();
  const dialog = c.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Registrar intervención" })).toBeDisabled();
  await dialog.getByLabel("Tipo de intervención").click();
  await c.getByRole("option", { name: "Tutoría" }).click();
  await dialog.getByLabel("Notas").fill("Tutoría semanal con el monitor de la materia");
  await attach(c, "P-04");
  await dialog.getByRole("button", { name: "Registrar intervención" }).click();
  await expect(c.getByText("Intervención registrada. La alerta está en intervención.")).toBeVisible();
  await expect(c.getByRole("button", { name: "Descartar alerta", exact: true })).toBeDisabled();
  await expect(c.getByLabel("Descartar alerta: No se puede descartar: tiene intervenciones")).toBeVisible();
  await c.getByRole("button", { name: "Resolver alerta" }).click();
  await attach(c, "P-05");
  await dialog.getByRole("button", { name: "Cancelar" }).click();
  await attach(c, "P-03");

  // ── 6.0: final grade and close ──
  await teacher.page.getByRole("tab", { name: "Calificaciones" }).click();
  await scores.nth(1).fill("40");
  await teacher.page.getByRole("button", { name: "Guardar Todo" }).click();
  await expect(teacher.page.getByText("Calificaciones guardadas")).toBeVisible();
  await call(admin, "PATCH", `/academic-periods/${period.id}/start-grading`);
  const closed = await call<{ expiredAlerts: number }>(admin, "POST", `/academic-periods/${period.id}/close`, {});
  expect(closed.expiredAlerts).toBe(1);
  await c.reload();
  await expect(c.getByText("Resultado final: Reprobó")).toBeVisible();
  await expect(c.getByText("Vencida").first()).toBeVisible();
  for (const name of ["Asignarme", "Registrar intervención", "Resolver alerta", "Descartar alerta"]) {
    await expect(c.getByRole("button", { name, exact: true })).toBeDisabled();
  }
});

test("SATA · administrator screens and route guards", async ({ browser }) => {
  const admin = await session(browser, "admin");
  const p = admin.page;
  await p.goto("/configuracion");
  await p.getByRole("tab", { name: "Alerta temprana" }).click();
  const evidence = p.getByLabel(/Evidencia mínima/);
  await evidence.fill("50");
  await expect(p.getByText("Con nota mínima 60 la evidencia no puede superar 40 %")).toBeVisible();
  await evidence.fill("20");
  await p.getByLabel("Período").click();
  await p.getByRole("option", { name: "2026-1" }).click();
  await p.getByRole("button", { name: "Reevaluar período" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Reevaluar período" }).click();
  await expect(p.getByText(/inscripciones evaluadas en/)).toBeVisible({ timeout: 30_000 });
  await attach(p, "P-06");

  await p.goto("/alertas-riesgo/modelo");
  await expect(p.getByRole("heading", { name: "Modelo predictivo" })).toBeVisible();
  await attach(p, "P-07");

  await p.goto("/coordinadores");
  await expect(p.getByText("La carrera LAE no tiene coordinador; sus alertas solo las verá el administrador.")).toBeVisible();
  await attach(p, "P-08");

  for (const who of ["teacher", "student"] as const) {
    const { page } = await session(browser, who);
    await expect(page.getByText("Alertas de riesgo")).toHaveCount(0);
    for (const path of ["/alertas-riesgo", "/alertas-riesgo/modelo", "/coordinadores"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/dashboard$/);
    }
  }
});
