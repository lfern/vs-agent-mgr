# Agent Session Manager

[English](README.md)

Extensión de VS Code que muestra todos los repos en los que has usado Claude Code, con sus
sesiones. No hay que configurar rutas: se leen del historial local. Está en
inglés y en español, según el idioma de VS Code.

![Sesiones abiertas con su estado, la lista de repos y un agente en una pestaña del editor](docs/screenshot.png)

- **Lista:** repos recientes arriba, con los worktrees dentro de su repo principal.
- **Añadir repo:** el `+` de la cabecera abre el selector de carpetas, para empezar en un repo donde
  aún no has usado Claude o solo añadirlo a la lista. Con clic derecho se quita, mientras no tenga sesiones.
- **Buscador:** por proyecto, repo y título.
- **Proyectos:** grupos tuyos de repos, sin relación con su carpeta. Arrastra un repo o usa
  "Mover a proyecto…". También puedes fijar repos arriba.
- **Cuentas:** elige una para ver solo sus proyectos, repos y sesiones, o "Todas". Cada carpeta
  `~/.claude*` con historial es una cuenta.
  Una sesión nueva usa la cuenta que diga el `.envrc` del repo (direnv, `CLAUDE_CONFIG_DIR`). Sin él,
  la que ya se usó en el repo y, si es nuevo, propone la de tu shell. Si hay dudas, pregunta.
- **Abrir:** al hacer clic en una sesión se reanuda en una pestaña del editor, en esta ventana y
  con su cuenta. Con clic derecho se abre en la ventana de su repo
  (nueva, si no la hay); si ya estaba abierta aquí, pregunta antes de moverla. El botón `+` empieza una nueva.
  Al salir de Claude se cierra la pestaña; si falla, el error queda a la vista hasta pulsar Intro.
- **Sesiones abiertas:** las que están en marcha, en esta ventana o en otra, con su estado. Las que
  esperan van primero. Un clic lleva a ellas. La de la pestaña que estás viendo aparece seleccionada.
- **Terminal:** abre una terminal normal donde trabaja un agente, con el botón de una sesión abierta o de
  su pestaña, o con clic derecho en una sesión, worktree o repo.
- **Avisos:** cuando una sesión abierta desde aquí termina (⭐) o te necesita (🔔), aparece un aviso,
  un contador en el icono y una marca en las listas y en su pestaña, hasta que la miras.
- **Cuota:** la barra de estado muestra la ventana de 5 h, la semana y lo gastado hoy, y avisa
  al acercarte a los límites.

Las sesiones lanzadas por scripts (`sdk-cli`) están ocultas; se muestran desde el menú `…`.

## Instalación

Descarga el `.vsix` de [Releases](https://github.com/lfern/vs-agent-mgr/releases) y ejecuta:

    code --install-extension vs-agent-mgr-<versión>.vsix

O, en VS Code, "Extensiones: Instalar desde VSIX…". Con WSL o SSH, instálala en el lado remoto, que es
donde está Claude Code.

Necesita:

- VS Code 1.93 o posterior.
- [Claude Code](https://claude.com/claude-code) instalado y con la sesión iniciada.
- `bash`. Solo se ha probado en Linux y WSL; en Windows sin WSL no funciona.
- Opcional: [direnv](https://direnv.net), para elegir la cuenta de cada repo con su `.envrc`.

## Ajustes

`agentMgr.sound`: sonido al terminar o necesitarte. Está desactivado para no duplicar los
hooks de Claude Code que ya suenen. En Linux usa `pw-play`, `paplay` o `aplay`.

`agentMgr.quota.*`: límites y avisos de la cuota.

## Cuota

Cada 5 minutos se pregunta a Claude Code con `claude -p "/usage"`, que no gasta tokens. Cuenta
todo el uso de la cuenta, también el de otros terminales. Si no responde, se usan los datos de las
sesiones abiertas desde aquí y, si son antiguos, se marca con un reloj.

Avisa con VS Code en primer plano, o en cuanto vuelves a él:

- **Ventana de 5 h y semana:** al 80% y al 95%.
- **Ritmo:** si llevas gastada más parte de la semana que la que ha pasado. Una vez al día, y nunca
  el primer día de la semana.
- **Hoy:** el presupuesto es lo que quedaba de la semana al empezar el día, repartido entre los
  días que faltan. Se cuenta desde la última lectura de ayer. Sin ella, desde la primera de hoy, y
  entonces se indica la hora.

## Varias sesiones en una ventana

Si tienes la extensión de Claude Code, una sesión puede mostrar esto cuando abres otra:

> Visual Studio Code switched to another Claude Code session · /ide to switch back

No es un error, y la sesión sigue funcionando. La extensión de Claude Code conecta cada ventana con una
sola sesión, la más reciente. Las demás no ven el texto que seleccionas ni el fichero que tienes abierto,
y muestran sus cambios en la terminal en vez de en el editor.

- Para volver a conectar una sesión, escribe `/ide` en ella.
- Para tener varias conectadas a la vez, abre cada repo en su ventana: clic derecho en la sesión.
- Sin la conexión, también puedes indicar un fichero y sus líneas: `@src/app.ts#L10-20`.

## Qué toca y qué no

El historial y los `settings.json` de Claude Code solo se leen. Los avisos y la
cuota usan hooks y una statusline propios que se pasan con `claude --settings`: solo afectan a las
sesiones abiertas desde aquí, y tu statusline se sigue ejecutando. Lo que guarda la extensión está
en su carpeta de almacenamiento de VS Code.

## Desarrollo

    npm install
    npm run check      # lint y tests
    npm run package    # crea el .vsix

Las reglas del código están en [AGENTS.md](AGENTS.md), para personas y para agentes.

## Licencia

[MIT](LICENSE). Proyecto independiente, sin relación con Anthropic. Claude es una marca de Anthropic.
