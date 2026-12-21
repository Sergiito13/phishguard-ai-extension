# PRIV-001 — Minimización de historial preexistente

Base: `36c3babd12864f40b4b3c9851cb15132d50b5b06` (BVR-008).
Rama: `feature/resilience-hardening`.

## Cambio funcional

BVR-006 identificó que el parser validaba propiedades conocidas pero
devolvía el objeto almacenado, incluyendo propiedades adicionales de
registros antiguos. Ahora el parser construye un objeto nuevo con:

- `id`, `origin`, `hostname`, `checkedAt`, `prediction`, `score`, `modelVersion`.

No copia campos extra, rutas históricas adicionales, parámetros ni objetos
anidados. Se mantiene la validación previa de origen HTTP(S) canónico,
hostname, clasificación, fecha y puntuación, la deduplicación y el máximo
de 50 entradas. Los registros inválidos se descartan conforme al parser
existente; no se intenta recuperar una URL inválida ni inventar datos.
Los valores de los siete campos válidos se conservan; no se pretende
detectar cadenas arbitrarias sensibles dentro de ID o versión de modelo.

## Reparación persistente progresiva

El servicio de historial regular utiliza su cola serializada existente para
reescribir la clave local de historial cuando una lectura autorizada
detecta un valor antiguo no canónico. La comparación no depende del orden de
las propiedades. Se consolidan registros válidos, orden, duplicados y límite.
Si la clave no existe, no se crea; si existe con un valor no interpretable,
se convierte en el array vacío que ya devolvía el parser.

No se ejecuta una migración global al arrancar. La reparación se realiza
cuando se lee el historial por el servicio, se guarda una clasificación
consentida (también si es duplicada y requiere limpieza) o se elimina un
registro. Un historial canónico no se reescribe al leerlo.
Incluso con el opt-in desactivado se pueden minimizar registros previos
al leer el historial; no se activa la preferencia ni se añade ninguna
clasificación. Desactivar y borrar siguen siendo operaciones distintas.

La reparación usa la misma clave, sin copias auxiliares ni exportaciones.
No cambia otras preferencias, permisos, caché de sesión, backend, IA ni
el esquema de mensajería. Una lectura directa a través de
`readHistoryData` proyecta los campos, pero no escribe.

- Si una lectura falla, no se escribe un array vacío.
- Si la reparación falla o supera el deadline, la lectura del servicio
  rechaza la operación; la UI no recibe una confirmación falsa.
- Se conserva el bloqueo de escrituras pendientes de RES-004; después
  de la resolución real se permite una nueva operación.
- La reparación, el borrado y las nuevas escrituras comparten la cola
  del servicio. No se repite automáticamente una escritura fallida.
- El acceso IPC sigue requiriendo contexto regular según la lógica
  existente. Una reparación iniciada en una lectura regular puede terminar
  si cambia la pestaña; no se devuelve el snapshot al contexto cambiado.
  La reparación solo minimiza datos locales ya existentes.

## Pruebas

18 casos nuevos en `lib/history/historyPrivacyMigration.test.ts`:
proyección exacta, ausencia de mutación, rechazo de registros inválidos,
orden, deduplicación, retención, idempotencia, migración de la clave local,
opt-in desactivado, ausencia de clave, reparación de raíz inválida,
errores de lectura/escritura, duplicados, cancelación, grabación,
eliminación, serialización con borrado y deadline/fence.

Solo se utilizan dominios example.test, respuestas y almacenamiento
sintéticos. Las pruebas no abren sitios externos ni perfiles personales.
El caso de deadline utiliza el temporizador real del servicio (1 s).
El preflight exige 755/755 tests en 46 archivos, compilación, lint,
build de ambos navegadores, assets, permisos y estabilidad.

## Aplicación

Desde el checkout limpio de la rama y commit base, ejecutar
`Apply-PRIV-001.ps1` y `Validate-PRIV-001.ps1` de la carpeta extraída.
Se modifican exclusivamente los dos módulos de historial y se añaden
este documento y el test. No se hacen commits, pushes ni merges.

El código de producción cambia; el tamaño exacto de RES-010/BVR-008 es
referencia histórica, no requisito de igualdad. Se exige el presupuesto
original de `benchmark:check` sin modificarlo y se registran los nuevos
bytes y deltas en `privacy-validation.json`. BVR-008 conserva su matriz
histórica (737 tests, tamaños anteriores); se ejecuta su self-test pero no
se interpreta su agregado antiguo como evidencia de la nueva revisión.

## Pendiente

Validar la suite completa en Bun/Windows, revisar diffs y deltas reales,
y repetir la aceptación en los navegadores instalados. Las pruebas
sintéticas no demuestran borrado físico, comportamiento de datos
sincronizados, ni que todas las instalaciones antiguas hayan leído y
reparado su historial. Tampoco resuelven todavía aislamiento real de
modo privado, retención por edad o retención del backend. La publicación
y el merge a develop siguen pendientes.
