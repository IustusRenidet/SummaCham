const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const backupService = require("../src/services/backupService");

const prepararCarpeta = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "panel-backups-"));
  backupService.config = { ...backupService.config, backupPath: dir, maxBackups: 3, dailyBackups: 2 };
  return dir;
};

const crear = (dir, nombre) => fs.writeFileSync(path.join(dir, nombre), nombre);

test("guarda una sola copia diaria por día, a partir del backup horario", () => {
  const dir = prepararCarpeta();
  crear(dir, "panel_2026-12-03_10-00-00-000Z.sqlite");
  const hoy = new Date(2026, 11, 3, 10, 0, 0);

  backupService._guardarCopiaDiaria(path.join(dir, "panel_2026-12-03_10-00-00-000Z.sqlite"), hoy);
  crear(dir, "panel_2026-12-03_11-00-00-000Z.sqlite");
  backupService._guardarCopiaDiaria(path.join(dir, "panel_2026-12-03_11-00-00-000Z.sqlite"), hoy);

  const diaria = path.join(dir, "panel_diario_2026-12-03.sqlite");
  assert.ok(fs.existsSync(diaria));
  // La de las 11 no reemplaza a la primera del día.
  assert.strictEqual(fs.readFileSync(diaria, "utf8"), "panel_2026-12-03_10-00-00-000Z.sqlite");
});

test("la limpieza respeta límites separados para horarias y diarias", async () => {
  const dir = prepararCarpeta();
  ["01", "02", "03", "04", "05"].forEach((h) => crear(dir, `panel_2026-12-03_${h}-00-00-000Z.sqlite`));
  ["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03"].forEach((d) => crear(dir, `panel_diario_${d}.sqlite`));
  // Hacer que las horarias tengan fechas de archivo ordenadas como su nombre.
  ["01", "02", "03", "04", "05"].forEach((h, i) => {
    const t = new Date(Date.UTC(2026, 11, 3, i + 1));
    fs.utimesSync(path.join(dir, `panel_2026-12-03_${h}-00-00-000Z.sqlite`), t, t);
  });

  await backupService._cleanOldBackups();

  const restantes = fs.readdirSync(dir).sort();
  assert.deepStrictEqual(
    restantes.filter((f) => f.startsWith("panel_diario_")),
    ["panel_diario_2026-12-02.sqlite", "panel_diario_2026-12-03.sqlite"],
  );
  assert.strictEqual(restantes.filter((f) => !f.startsWith("panel_diario_")).length, 3);
});
