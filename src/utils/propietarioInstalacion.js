const path = require("path").win32;

/**
 * El instalador es por usuario (nsis.perMachine = false), así que el .exe vive en
 * C:\Users\<propietario>\AppData\Local\Programs\PanelAMCHAM\. Electron guarda la
 * base de datos en el AppData de quien ABRE el programa, no de quien lo instaló:
 * si otra cuenta de Windows lo abre, usa otra base y, si se queda con el puerto,
 * la página web empieza a servir esos datos. Por eso solo el dueño de la
 * instalación puede abrirlo.
 *
 * Devuelve { permitido, propietario, actual }. Si el .exe no está dentro de un
 * perfil de usuario (p. ej. instalado en Program Files) no hay dueño y se permite.
 */
const verificarPropietarioInstalacion = ({ exePath, homeDir }) => {
  const actual = path.basename(homeDir);
  const raizPerfiles = path.dirname(homeDir);
  const relativa = path.relative(raizPerfiles, exePath);

  const fueraDePerfiles =
    !relativa || relativa === ".." || relativa.startsWith(`..${path.sep}`) || path.isAbsolute(relativa);
  if (fueraDePerfiles) {
    return { permitido: true, propietario: null, actual };
  }

  const carpetaPropietario = path.join(raizPerfiles, relativa.split(path.sep)[0]);
  return {
    // path.win32.relative compara sin distinguir mayúsculas, como Windows.
    permitido: path.relative(carpetaPropietario, homeDir) === "",
    propietario: path.basename(carpetaPropietario),
    actual,
  };
};

module.exports = { verificarPropietarioInstalacion };
