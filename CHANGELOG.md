# Cambios

Formato basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [0.3.0] - 2026-12-29

### Añadido
- "Añadir repo…": elige cualquier carpeta para empezar una sesión en ella o solo añadirla a la lista,
  aunque nunca hayas usado Claude allí.
- "Quitar de la lista", para los repos sin sesiones.
- La cuenta de cada repo se detecta con direnv (`CLAUDE_CONFIG_DIR` en su `.envrc`) y con tu shell.

### Cambiado
- La extensión se llama ahora "Agent Session Manager" (antes "Agent Manager") y tiene icono nuevo.
- Una sesión nueva usa la cuenta que indique el `.envrc` del repo. Antes solo contaba el historial.

## [0.2.6] - 2026-12-28

### Añadido
- Vista "Sesiones abiertas", con las de todas las ventanas.
- Marcas ⭐ y 🔔 en las pestañas de las sesiones que han terminado o te necesitan.

## [0.2.5] - 2026-12-28

### Añadido
- Avisos de la ventana de 5 h, de la semana y del ritmo de gasto.

### Cambiado
- La cuota se pregunta a Claude Code con `/usage`, así que cuenta todo el uso de la cuenta.

### Eliminado
- La lectura de los datos de usage-guard, que ya no hace falta.

## [0.2.4] - 2026-12-28

### Añadido
- Si usage-guard está instalado, se usa su inicio del día para la cuota.

## [0.2.3] - 2026-12-28

### Cambiado
- La terminal termina con el agente y no deja una shell detrás. Si el agente falla, el error queda a la
  vista hasta pulsar Intro.

## [0.2.2] - 2026-12-28

### Añadido
- Al cerrar la pestaña de una sesión se ofrece reabrirla.

### Cambiado
- La pestaña se cierra al salir de Claude.

## [0.2.1] - 2026-12-28

### Añadido
- Una sesión abierta se puede mover a la ventana de su repo.

### Corregido
- La cuenta elegida sale en la barra de estado aunque aún no tenga datos de cuota.

## [0.2.0] - 2026-12-28

### Añadido
- Cuentas: elige una para ver solo sus proyectos, repos y sesiones.
- Cuota propia, con presupuesto diario y avisos, sin depender de usage-guard.

### Cambiado
- Las sesiones se abren en la ventana actual. En la de su repo, con clic derecho.

## [0.1.0] - 2026-12-28

### Añadido
- Primera versión: lista de repos y sesiones, buscador, proyectos, repos fijados y avisos.
