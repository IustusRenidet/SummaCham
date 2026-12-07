/**
 * Arranca solo el servidor web del panel, sin ventana.
 *
 * Lo ejecuta la tarea programada "PanelAMCHAM Servidor" mediante
 * resources\servidor\iniciar-servidor.cmd, que corre el mismo PanelAMCHAM.exe
 * instalado con ELECTRON_RUN_AS_NODE=1. Así la página sigue en línea aunque
 * nadie tenga la sesión de Windows abierta. Usa la misma carpeta de datos, los
 * mismos secretos y el mismo .env.production que la app de escritorio.
 *
 * Si el panel ya responde en el puerto (por ejemplo, la app de escritorio está
 * abierta), sale sin hacer nada; la tarea lo reintenta cada minuto.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const PUERTO = 3005;
const DIAS_LOG = 30;
// Mientras la app de escritorio instala una actualización, no arrancar: el
// instalador necesita reemplazar PanelAMCHAM.exe y este proceso lo bloquearía.
const MINUTOS_PAUSA_ACTUALIZACION = 5;

const carpetaUsuario = path.join(
  process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"),
  "panel-amcham"
);
const carpetaDatos = path.join(carpetaUsuario, "datos");

const fechaLocal = (d = new Date()) => {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

const panelYaResponde = () =>
  new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port: PUERTO, path: "/api/salud", timeout: 3000 },
      (res) => {
        let cuerpo = "";
        res.on("data", (c) => (cuerpo += c));
        res.on("end", () => resolve(res.statusCode === 200 && cuerpo.includes('"ok"')));
      }
    );
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(false));
  });

const actualizacionEnCurso = () => {
  try {
    const { mtimeMs } = fs.statSync(path.join(carpetaUsuario, "actualizando.lock"));
    return Date.now() - mtimeMs < MINUTOS_PAUSA_ACTUALIZACION * 60 * 1000;
  } catch (_) {
    return false;
  }
};

// La tarea programada no tiene consola: copiar lo que el servidor escribe en
// consola a datos\logs\servidor-AAAA-MM-DD.log (se guardan 30 días).
const duplicarConsolaEnArchivo = (carpetaLogs) => {
  try {
    fs.mkdirSync(carpetaLogs, { recursive: true });
    const limite = Date.now() - DIAS_LOG * 24 * 60 * 60 * 1000;
    for (const nombre of fs.readdirSync(carpetaLogs)) {
      if (!/^servidor-\d{4}-\d{2}-\d{2}\.log$/.test(nombre)) continue;
      const ruta = path.join(carpetaLogs, nombre);
      if (fs.statSync(ruta).mtimeMs < limite) fs.unlinkSync(ruta);
    }
  } catch (_) {
    // Sin logs no es motivo para no arrancar el servidor.
  }

  for (const nombre of ["stdout", "stderr"]) {
    const stream = process[nombre];
    const original = stream.write.bind(stream);
    stream.write = (chunk, ...resto) => {
      try {
        fs.appendFileSync(path.join(carpetaLogs, `servidor-${fechaLocal()}.log`), chunk);
      } catch (_) {
        // El log nunca debe tumbar el servidor.
      }
      try {
        return original(chunk, ...resto);
      } catch (_) {
        return true;
      }
    };
  }
};

// Si se detiene la tarea, Windows cierra cmd.exe pero no necesariamente este
// proceso; sin esto el servidor quedaría huérfano ocupando el puerto.
const salirSiTerminaElPadre = () => {
  const padre = process.ppid;
  setInterval(() => {
    try {
      process.kill(padre, 0);
    } catch (error) {
      if (error.code !== "ESRCH") return; // EPERM: existe, seguir vivos.
      console.log(`El proceso que lanzó el servidor (PID ${padre}) terminó; cerrando.`);
      process.exit(0);
    }
  }, 5000).unref();
};

const main = async () => {
  if (actualizacionEnCurso()) process.exit(0);
  if (await panelYaResponde()) process.exit(0);

  // Nunca crear una base nueva: si no está la de siempre, algo está mal
  // (usuario equivocado en la tarea, perfil distinto) y es mejor no servir.
  if (!fs.existsSync(path.join(carpetaDatos, "panel.sqlite"))) {
    console.error(`❌ No existe ${path.join(carpetaDatos, "panel.sqlite")}. No se arranca.`);
    process.exit(1);
  }

  // Lo mismo que main.js hace en la app de escritorio, en el mismo orden.
  process.env.PANELAMCHAM_DATA_DIR = carpetaDatos;
  process.env.NODE_ENV = process.env.NODE_ENV || "production";
  // env-config busca .env.production junto al .exe, como en la app empaquetada.
  process.env.PANELAMCHAM_APP_DIR = path.dirname(process.execPath);
  process.chdir(carpetaUsuario);

  duplicarConsolaEnArchivo(path.join(carpetaDatos, "logs"));
  console.log(`\n===== Panel AMCHAM (tarea programada) ${new Date().toISOString()} =====`);
  console.log(`  Datos: ${carpetaDatos}`);
  salirSiTerminaElPadre();

  require("../utils/secretsManager").inicializarSecretos(carpetaUsuario);
  require("../config/env-config").setupEnvironment();

  const iniciarServidor = require("../server");
  const servidor = iniciarServidor(PUERTO);
  servidor.on("error", (error) => {
    if (servidor.listening) return;
    console.error(
      error?.code === "EADDRINUSE"
        ? `❌ El puerto ${PUERTO} está ocupado por otro programa.`
        : `❌ No se pudo iniciar el servidor: ${error?.message || error}`
    );
    process.exit(1);
  });
};

main();
