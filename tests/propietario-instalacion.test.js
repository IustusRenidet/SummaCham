const test = require("node:test");
const assert = require("node:assert");
const { verificarPropietarioInstalacion } = require("../src/utils/propietarioInstalacion");

const EXE = "C:\\Users\\Administrador\\AppData\\Local\\Programs\\PanelAMCHAM\\PanelAMCHAM.exe";

test("el usuario que instaló puede abrir el panel", () => {
  const r = verificarPropietarioInstalacion({ exePath: EXE, homeDir: "C:\\Users\\Administrador" });
  assert.deepStrictEqual(r, { permitido: true, propietario: "Administrador", actual: "Administrador" });
});

test("otra cuenta de Windows (caso RESPALDOS) no puede abrirlo", () => {
  const r = verificarPropietarioInstalacion({
    exePath: EXE,
    homeDir: "C:\\Users\\RESPALDOS.WIN-JFC245VOD54",
  });
  assert.strictEqual(r.permitido, false);
  assert.strictEqual(r.propietario, "Administrador");
  assert.strictEqual(r.actual, "RESPALDOS.WIN-JFC245VOD54");
});

test("un perfil con nombre parecido no cuenta como el dueño", () => {
  const r = verificarPropietarioInstalacion({ exePath: EXE, homeDir: "C:\\Users\\Administrador2" });
  assert.strictEqual(r.permitido, false);
});

test("mayúsculas distintas en la ruta siguen siendo el mismo usuario", () => {
  const r = verificarPropietarioInstalacion({ exePath: EXE, homeDir: "c:\\users\\ADMINISTRADOR" });
  assert.strictEqual(r.permitido, true);
});

test("instalado fuera de los perfiles (Program Files) no se restringe", () => {
  const r = verificarPropietarioInstalacion({
    exePath: "C:\\Program Files\\PanelAMCHAM\\PanelAMCHAM.exe",
    homeDir: "C:\\Users\\RESPALDOS",
  });
  assert.strictEqual(r.permitido, true);
  assert.strictEqual(r.propietario, null);
});
