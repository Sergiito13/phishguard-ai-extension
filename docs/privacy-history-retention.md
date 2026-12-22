# PRIV-002 — Retención y eliminación local del historial

Base: `b94da0bc68c8be37207fb155d04ef3e91acf3d5a` (PRIV-001).
Rama: `feature/resilience-hardening`.

## Política

Configuración > Guardar historial de análisis > Conservar historial.
El selector ofrece sin límite de edad, 7, 30 o 90 días. La selección no
modifica datos hasta pulsar Aplicar. Se advierte que este cambio elimina
registros caducados. Todas las opciones conservan el máximo de 50 entradas.

- Sin límite de edad es el comportamiento anterior: evita eliminar registros
  antiguos por la mera actualización de la extensión. Se mantiene el opt-in
  desactivado por defecto. Un valor de retención ausente o inválido conserva
  esta política no destructiva; los únicos valores aceptados para escribir
  son 0, 7, 30 y 90 (números).
- Un registro caduca cuando han transcurrido al menos los días elegidos desde
  su fecha de análisis (cada día equivale a 24 h). Se emplea el reloj de pared
  del dispositivo; ajustar el reloj puede retrasar o adelantar la limpieza.
- Al cambiar de política se aplica la más restrictiva de la anterior y la nueva
  durante la limpieza, sin recuperar registros ya caducados. Una vez guardado
  el nuevo plazo, se aplica a operaciones posteriores.
- El historial se limpia al aplicar la configuración, leerlo mediante el
  servicio regular, guardar una clasificación consentida (incluidos
  duplicados) o eliminar un registro. La lectura directa y el popup también
  filtran los registros caducados, sin escribir directamente.
- No hay alarma ni proceso periódico: la eliminación es oportunista cuando
  se usa el historial. Con el navegador cerrado o sin usar el historial, los
  registros pueden permanecer en disco después de vencer. No es un plazo de
  borrado físico garantizado ni se refresca una vista inmóvil solo por vencer
  el plazo.

La preferencia `phishguard:historyRetentionDays` se guarda localmente, nunca
activa el historial ni modifica el consentimiento. La reparación de registros
de PRIV-001 y el filtrado por fecha se combinan. Al desactivar el historial se
detiene la grabación, pero se sigue respetando un plazo previamente elegido.
Vaciar el historial conserva la preferencia e invalida grabaciones pendientes;
una eliminación individual no impide análisis futuros del mismo origen.

## Integración y consistencia

El nuevo comando de retención se valida mediante un conjunto cerrado de
valores en el parser IPC y en el servicio. Usa la autorización de popup
regular existente y no se ofrece en navegación privada/desconocida.
El servicio mantiene su cola serializada y deadlines. Los cambios de
preferencia y registros se solicitan juntos en una sola llamada a storage.set
cuando ambos cambian, sin prometer una transacción de disco. Un fallo rechaza
la operación; un timeout puede completarse tarde y mantiene el fence hasta
la resolución real. No se repiten escrituras automáticamente. No se crea
historial vacío al elegir un plazo sin datos previos.

No se cambian permisos, manifiestos, contenido de las peticiones API, modelo,
backend, caché de sesión ni archivos de datos. Se actualizan textos ES/EN.
La preferencia es de todo el perfil regular de la extensión.

## Validación

24 nuevos tests sintéticos en `lib/history/historyRetention.test.ts`:
plazos y límites exactos, compatibilidad del valor por defecto, aplicación y
cambio de política, limpieza sin consentimiento activo, persistencia,
deduplicación, concurrencia, errores, timeout, borrado e IPC. No usan perfiles
reales ni solicitudes externas. El reloj se inyecta en las pruebas; el
deadline mantiene su temporizador real de 1 s.

Preflight previsto: 779/779 tests en 47 archivos, incluyendo 24/24 nuevos,
TypeScript, ESLint, ambos builds, auditoría de permisos, assets, presupuestos
originales de rendimiento y estabilidad sintética. Se registran los tamaños
actuales comparados con PRIV-001 (Chromium 634555 B, Firefox 634672 B,
JavaScript 427138 B, inicio popup 334723 B). No se aumentan los presupuestos.
BVR-008 es una evidencia histórica y solo se repite su self-test, no su antiguo
agregado de tamaños exactos.

Desde la raíz del repositorio limpio, ejecutar `Apply-PRIV-002.ps1` y
`Validate-PRIV-002.ps1` de la carpeta extraída. El paquete modifica solo las
rutas declaradas; no realiza commit, push ni merge. El resultado automatizado
no equivale a aceptación de publicación. Quedan pendientes pruebas visuales
del selector, permisos, aislamiento privado y persistencia real en ambos
navegadores, además de revisión de la revisión definitiva.
