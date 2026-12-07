const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  dialog,
  Notification,
} = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const { autoUpdater } = require("electron-updater");
const AutoLaunch = require("auto-launch");
const {
  verificarPropietarioInstalacion,
} = require("./src/utils/propietarioInstalacion");

// Configurar autoUpdater
autoUpdater.autoDownload = false; // No descargar automáticamente, preguntar primero
autoUpdater.autoInstallOnAppQuit = true; // Instalar al cerrar la app

// Garantizar una única instancia de la aplicación
const gotTheLock = app.requestSingleInstanceLock();

const isDev = process.env.NODE_ENV === "development" || !app.isPackaged;
console.log("🔍 Iniciando aplicación...");
console.log("  Lock obtenido:", gotTheLock);
console.log("  Packaged:", app.isPackaged);
console.log("  NODE_ENV:", process.env.NODE_ENV);
console.log("  Modo:", isDev ? "🛠️ DESARROLLO" : "📦 PRODUCCIÓN");

if (!gotTheLock) {
  console.log("⚠️ Otra instancia ya está corriendo, cerrando esta...");
  app.quit();
} else {
  let mainWindow = null;
  let tray = null;
  let isQuitting = false;

  // Manejar Ctrl+C en la terminal (solo en desarrollo)
  if (isDev) {
    process.on("SIGINT", () => {
      console.log("\n🛑 Ctrl+C detectado - Cerrando aplicación...");
      isQuitting = true;
      app.quit();
    });

    process.on("SIGTERM", () => {
      console.log("\n🛑 SIGTERM recibido - Cerrando aplicación...");
      isQuitting = true;
      app.quit();
    });
  }

  const resolveAssetPath = (...segments) => {
    // En desarrollo, usar la ruta del proyecto
    if (!app.isPackaged) {
      return path.join(__dirname, ...segments);
    }

    // En producción, buscar en process.resourcesPath primero (donde están los recursos extraídos)
    // Si no existe ahí, usar app.getAppPath() (dentro del ASAR)
    const resourcePath = path.join(process.resourcesPath, ...segments);

    if (fs.existsSync(resourcePath)) {
      return resourcePath;
    }

    // Fallback a la ruta del ASAR
    return path.join(app.getAppPath(), ...segments);
  };

  const crearAutoLauncher = () =>
    new AutoLaunch({
      name: "PanelAMCHAM",
      path: app.getPath("exe"),
    });

  // Otra cuenta de Windows abrió el panel: avisar, quitar el auto-inicio que una
  // versión anterior pudo registrar en esa cuenta (si no, se volvería a abrir en
  // cada inicio de sesión) y cerrar sin levantar el servidor.
  const cerrarPorUsuarioNoPropietario = async ({ propietario, actual }) => {
    console.warn(
      `⛔ Panel instalado en la cuenta "${propietario}" y abierto por "${actual}". Cerrando.`
    );
    try {
      await crearAutoLauncher().disable();
    } catch (err) {
      console.warn("No se pudo quitar el auto-inicio de esta cuenta:", err?.message);
    }
    dialog.showMessageBoxSync({
      type: "warning",
      title: "Panel AMCHAM",
      message: "Esta cuenta de Windows no puede abrir el Panel AMCHAM",
      detail:
        `El panel está instalado en la cuenta "${propietario}" y solo puede abrirse desde ahí.\n` +
        `Cuenta actual: "${actual}".\n\n` +
        "Si se abriera desde otra cuenta, la página web mostraría otra base de datos. " +
        "Esta copia se cerrará y no volverá a abrirse sola en esta cuenta.",
      buttons: ["Entendido"],
    });
    isQuitting = true;
    app.exit(0);
  };

  // ¿Ya hay un panel sirviendo en el puerto? Pasa cuando la tarea programada
  // "PanelAMCHAM Servidor" lo arrancó. Entonces esta app solo muestra la ventana.
  const panelYaResponde = (puerto) =>
    new Promise((resolve) => {
      const req = http.get(
        { host: "127.0.0.1", port: puerto, path: "/api/salud", timeout: 2000 },
        (res) => {
          let cuerpo = "";
          res.on("data", (c) => (cuerpo += c));
          res.on("end", () =>
            resolve(res.statusCode === 200 && cuerpo.includes('"ok"'))
          );
        }
      );
      req.on("timeout", () => req.destroy());
      req.on("error", () => resolve(false));
    });

  // Mientras se instala una actualización, la tarea programada no debe
  // arrancar el servidor (bloquearía PanelAMCHAM.exe). Ver arrancar-servidor.js.
  let actualizacionDescargada = false;
  const rutaCandadoActualizacion = () =>
    path.join(app.getPath("userData"), "actualizando.lock");

  app.on("before-quit", () => {
    if (!actualizacionDescargada || !app.isPackaged) return;
    try {
      fs.writeFileSync(rutaCandadoActualizacion(), new Date().toISOString());
    } catch (err) {
      console.warn("No se pudo escribir el candado de actualización:", err.message);
    }
  });

  // Configuración de Auto-Inicio
  const configureAutoLaunch = () => {
    const autoLauncher = crearAutoLauncher();

    autoLauncher
      .isEnabled()
      .then((isEnabled) => {
        if (!isEnabled) autoLauncher.enable();
      })
      .catch((err) => {
        console.warn("Error configurando auto-launch:", err);
      });
  };

  // Sistema de actualizaciones automáticas
  const setupAutoUpdater = () => {
    if (!app.isPackaged) {
      console.log("⚠️ Actualizaciones deshabilitadas en modo desarrollo");
      return;
    }

    // Configurar logger (usar console directamente, sin configurar transports que no existen)
    autoUpdater.logger = console;

    // Evento: Verificando actualizaciones
    autoUpdater.on("checking-for-update", () => {
      console.log("🔍 Verificando actualizaciones...");
    });

    // Evento: Actualización disponible
    autoUpdater.on("update-available", (info) => {
      console.log("✨ Nueva actualización disponible:", info.version);

      const response = dialog.showMessageBoxSync(mainWindow, {
        type: "info",
        title: "Actualización disponible",
        message: `Nueva versión ${info.version} disponible`,
        detail: `Versión actual: ${app.getVersion()}\nNueva versión: ${
          info.version
        }\n\n¿Deseas descargar e instalar la actualización?`,
        buttons: ["Descargar ahora", "Más tarde"],
        defaultId: 0,
        cancelId: 1,
      });

      if (response === 0) {
        autoUpdater.downloadUpdate();

        // Mostrar notificación
        if (Notification.isSupported()) {
          new Notification({
            title: "Descargando actualización",
            body: `Descargando versión ${info.version}...`,
            icon: resolveAssetPath("icono", "icono.png"),
          }).show();
        }
      }
    });

    // Evento: No hay actualizaciones
    autoUpdater.on("update-not-available", (info) => {
      console.log("✓ Aplicación actualizada (versión " + info.version + ")");
    });

    // Evento: Error al buscar actualizaciones
    autoUpdater.on("error", (err) => {
      console.error("❌ Error en auto-updater:", err);

      if (mainWindow && mainWindow.isVisible()) {
        dialog.showErrorBox(
          "Error de actualización",
          `No se pudo verificar actualizaciones:\n${err.message}`
        );
      }
    });

    // Evento: Progreso de descarga
    autoUpdater.on("download-progress", (progressObj) => {
      const message = `Descargando: ${Math.round(progressObj.percent)}%`;
      console.log(message);

      // Actualizar título de la ventana con el progreso
      if (mainWindow) {
        mainWindow.setTitle(`Panel AMCHAM - ${message}`);
      }
    });

    // Evento: Actualización descargada
    autoUpdater.on("update-downloaded", (info) => {
      console.log("✓ Actualización descargada:", info.version);
      actualizacionDescargada = true;

      // Restaurar título
      if (mainWindow) {
        mainWindow.setTitle("Panel AMCHAM");
      }

      const response = dialog.showMessageBoxSync(mainWindow, {
        type: "info",
        title: "Actualización lista",
        message: "La actualización se ha descargado correctamente",
        detail: `Versión ${info.version} lista para instalar.\n\n¿Deseas reiniciar ahora para aplicar la actualización?`,
        buttons: ["Reiniciar ahora", "Reiniciar más tarde"],
        defaultId: 0,
        cancelId: 1,
      });

      if (response === 0) {
        isQuitting = true;
        autoUpdater.quitAndInstall(false, true);
      } else {
        // Notificar que se instalará al cerrar
        if (Notification.isSupported()) {
          new Notification({
            title: "Actualización pendiente",
            body: "La actualización se instalará cuando cierres la aplicación",
            icon: resolveAssetPath("icono", "icono.png"),
          }).show();
        }
      }
    });

    // Verificar actualizaciones al iniciar
    setTimeout(() => {
      console.log("🔄 Verificando actualizaciones automáticamente...");
      autoUpdater.checkForUpdates().catch((err) => {
        console.warn("⚠️ No se pudo verificar actualizaciones:", err.message);
      });
    }, 5000); // Esperar 5 segundos después del inicio
  };

  const createTray = () => {
    const iconName = process.platform === "win32" ? "icono.ico" : "icono.png";
    const iconPath = resolveAssetPath("icono", iconName);

    // Crear nativeImage para asegurar que el ícono se cargue correctamente
    const trayIcon = nativeImage.createFromPath(iconPath);

    tray = new Tray(trayIcon);
    tray.setToolTip("Panel Financiero AMCHAM");

    const contextMenu = Menu.buildFromTemplate([
      {
        label: "Abrir Panel",
        click: () => {
          if (mainWindow) {
            mainWindow.show();
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
          } else {
            createWindow();
          }
        },
      },
      {
        label: "Buscar actualizaciones",
        click: () => {
          if (!app.isPackaged) {
            dialog.showMessageBox(mainWindow, {
              type: "info",
              title: "Modo desarrollo",
              message:
                "Las actualizaciones solo están disponibles en la versión empaquetada",
            });
            return;
          }

          console.log("🔍 Verificación manual de actualizaciones...");
          autoUpdater.checkForUpdates().catch((err) => {
            dialog.showErrorBox(
              "Error",
              `No se pudo verificar actualizaciones:\n${err.message}`
            );
          });
        },
      },
      { type: "separator" },
      {
        label: "Reiniciar Servidor",
        click: () => {
          app.relaunch();
          app.exit(0);
        },
      },
      {
        label: "Salir (Detener Servicio)",
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);

    tray.setContextMenu(contextMenu);

    tray.on("double-click", () => {
      if (mainWindow) {
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  };

  const createWindow = () => {
    const iconName = process.platform === "win32" ? "icono.ico" : "icono.png";
    const iconPath = resolveAssetPath("icono", iconName);

    // Crear nativeImage para asegurar que el ícono se cargue correctamente
    const appIcon = nativeImage.createFromPath(iconPath);

    console.log("📍 Ruta del icono:", iconPath);
    console.log("🎨 Icono cargado:", !appIcon.isEmpty());

    mainWindow = new BrowserWindow({
      width: 1400,
      height: 900,
      minWidth: 1024,
      minHeight: 720,
      backgroundColor: "#f3f6f1",
      autoHideMenuBar: true,
      icon: appIcon, // Usar nativeImage en lugar de ruta
      title: "Panel AMCHAM",
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    // En Windows, establecer el ícono explícitamente después de crear la ventana
    if (process.platform === "win32" && mainWindow && !appIcon.isEmpty()) {
      mainWindow.setIcon(appIcon);
      
      // Forzar actualización del overlay icon (para taskbar)
      mainWindow.setOverlayIcon(appIcon, 'Panel AMCHAM');

      // Para Windows 7+: Establecer el AppUserModelId para mejor identificación en taskbar
      if (app.isPackaged) {
        app.setAppUserModelId("com.summa.cham.panelamcham");
      }
    }

    // Cargar desde el servidor Node.js externo en puerto 3005
    mainWindow.loadURL("http://localhost:3005");

    // Abrir DevTools en desarrollo
    const isDev = process.env.NODE_ENV === "development" || !app.isPackaged;
    if (isDev) {
      // Abrir DevTools en una ventana separada más pequeña
      mainWindow.webContents.openDevTools({ mode: "detach" });

      // Reducir el tamaño de la ventana principal para dejar espacio a DevTools
      mainWindow.setSize(1100, 800);
      mainWindow.center();

      console.log("🔧 DevTools abiertas (modo desarrollo)");
    }

    // Interceptar cierre para minimizar en lugar de salir
    mainWindow.on("close", (event) => {
      if (!isQuitting) {
        event.preventDefault();
        mainWindow.hide();
        // Opcional: Notificar al usuario que la app sigue corriendo
        if (tray) {
          tray.displayBalloon({
            title: "Panel AMCHAM",
            content: "La aplicación sigue ejecutándose en segundo plano.",
          });
        }
      }
      return false;
    });

    mainWindow.webContents.on(
      "did-fail-load",
      (_e, code, desc, _url, isMainFrame) => {
        console.error("Fallo al cargar vista:", { code, desc, isMainFrame });
      }
    );
  };

  app.whenReady().then(async () => {
    if (app.isPackaged && process.platform === "win32") {
      const propietario = verificarPropietarioInstalacion({
        exePath: app.getPath("exe"),
        homeDir: os.homedir(),
      });
      if (!propietario.permitido) {
        await cerrarPorUsuarioNoPropietario(propietario);
        return;
      }
    }

    const userDataPath = app.getPath("userData");
    const appDataPath = app.getPath("appData");
    if (!process.env.PANELAMCHAM_DATA_DIR) {
      // En desarrollo, Electron usa "Electron" como userData.
      // Forzamos la ruta del app real para mantener consistencia con producción.
      const dataDir = app.isPackaged
        ? path.join(userDataPath, "datos")
        : path.join(appDataPath, "panel-amcham", "datos");
      process.env.PANELAMCHAM_DATA_DIR = dataDir;
    }

    // Cuando Windows arranca el panel al iniciar sesión, el directorio de
    // trabajo es C:\Windows\System32 y todo lo que usa process.cwd() falla
    // (p. ej. "Exportar JSON" de layouts daba EPERM). Trabajar desde la carpeta
    // del usuario hace que process.cwd()/datos sea la misma carpeta de datos.
    if (app.isPackaged) {
      try {
        process.chdir(userDataPath);
      } catch (err) {
        console.warn("No se pudo cambiar el directorio de trabajo:", err.message);
      }
    }

    // Configurar AppUserModelId ANTES de crear ventanas/tray
    if (process.platform === "win32") {
      app.setAppUserModelId("com.summa.cham.panelamcham");
    }

    // Inicializar secretos seguros ANTES de configurar el entorno
    // Esto garantiza que JWT_SECRET y SESSION_SECRET estén disponibles
    try {
      const { inicializarSecretos } = require("./src/utils/secretsManager");
      inicializarSecretos(userDataPath);
      console.log("✓ Secretos de seguridad inicializados");
    } catch (err) {
      console.error("❌ Error inicializando secretos:", err.message);
      // Continuar de todas formas, el servidor puede tener valores por defecto en desarrollo
    }

    // Configurar variables de entorno según modo (development/production)
    const { setupEnvironment } = require("./src/config/env-config");
    const envConfig = setupEnvironment();

    if (app.isPackaged) {
      try {
        fs.rmSync(rutaCandadoActualizacion(), { force: true });
      } catch (_) {
        // Si no se puede borrar, caduca solo a los 5 minutos.
      }
    }

    if (await panelYaResponde(envConfig.server.port)) {
      console.log(
        `✓ El panel ya está en línea en el puerto ${envConfig.server.port} (tarea programada); solo se abre la ventana.`
      );
      createTray();
      createWindow();
      if (process.platform === "win32" || process.platform === "linux") {
        configureAutoLaunch();
      }
      setupAutoUpdater();
      return;
    }

    // Iniciar servidor Node.js como servicio
    let servidor = null;
    try {
      console.log("🚀 Iniciando servidor backend...");
      console.log(
        `   Modo: ${envConfig.isDevelopment ? "DESARROLLO" : "PRODUCCIÓN"}`
      );
      console.log(
        `   Firebird: ${envConfig.firebird.host}:${envConfig.firebird.port}`
      );
      console.log(`   Servidor: http://localhost:${envConfig.server.port}`);

      const iniciarServidor = require("./src/server");
      servidor = iniciarServidor(envConfig.server.port);

      if (!servidor) {
        throw new Error("El servidor no se pudo iniciar");
      }

      // listen() reporta sus errores de forma asíncrona. Antes, si el puerto
      // estaba ocupado, la app se quedaba junto al reloj sin servir la página.
      servidor.on("error", (error) => {
        if (servidor.listening) return;
        const puertoOcupado = error?.code === "EADDRINUSE";
        dialog.showMessageBoxSync({
          type: "error",
          title: "Panel AMCHAM",
          message: puertoOcupado
            ? "El Panel AMCHAM ya está abierto en este servidor"
            : "No se pudo iniciar el servidor del Panel AMCHAM",
          detail: puertoOcupado
            ? `El puerto ${envConfig.server.port} ya lo usa otro programa, casi siempre el panel ` +
              "abierto en otra sesión de Windows. Esta copia se cerrará."
            : `${error?.message || error}\n\nEsta copia se cerrará.`,
          buttons: ["Cerrar"],
        });
        isQuitting = true;
        app.exit(1);
      });

      console.log("✓ Servidor backend iniciado en puerto 3005");
      console.log("✓ Esperando conexión del servidor...");
      console.log("✓ Accesible localmente en http://localhost:3005");
      console.log("✓ Accesible públicamente vía túnel HTTPS");

      // Esperar a que el servidor esté listo antes de crear la ventana
      setTimeout(() => {
        console.log("Creando ventana Electron y tray...");
        createTray();
        createWindow();
        console.log("✓ Aplicación lista - Servicio activo");
      }, 1500);
    } catch (e) {
      console.error("❌ Error fatal iniciando el servidor:");
      console.error("  Mensaje:", e.message);
      console.error("  Stack:", e.stack);
      console.error("  Stack:", e.stack);

      const { dialog } = require("electron");
      dialog.showErrorBox(
        "Error al iniciar servicio",
        `No se pudo iniciar el servidor:\n\n${e.message}\n\nLa aplicación se cerrará.`
      );
      app.quit();
      return;
    }

    if (process.platform === "win32" || process.platform === "linux") {
      configureAutoLaunch();
    }

    // Configurar sistema de actualizaciones
    setupAutoUpdater();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on("second-instance", () => {
    // Si el usuario intenta abrir otra instancia, enfocamos la existente
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      if (!mainWindow.isVisible()) mainWindow.show();
      mainWindow.focus();
    }
  });

  // Solo salir explícitamente si isQuitting es true (manejado arriba)
  app.on("window-all-closed", () => {
    // No hacer nada, mantener el proceso vivo
  });
}
