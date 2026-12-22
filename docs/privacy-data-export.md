# PRIV-008 — Exportación local de datos

Base: `52b23fde3644eb9c5f12fc985e1260e6b4e36cc8` (PRIV-007).
Rama: `feature/resilience-hardening`.

## Control de usuario

Desde Configuración > Privacidad y seguridad > Exportar mis datos,
una acción explícita solicita un archivo JSON con las preferencias
guardadas y el historial local existente. No está disponible en
ventana privada ni en un contexto desconocido. No se exportan datos
automáticamente al abrir la extensión.

La exportación es un archivo **sin cifrar**. Los orígenes y la fecha de
cada análisis pueden revelar hábitos de navegación: no se recomienda
compartir el archivo ni guardarlo en una ubicación pública. El nombre
del archivo no incluye dominios, usuario ni identificadores del equipo.
El navegador controla el destino y la finalización de la descarga.
La interfaz solo confirma que se solicitó, no que se guardó en disco.

## Esquema 1

- schemaVersion (1), exportedAt (fecha ISO UTC).
- preferences: autoAnalyzeOnOpen, backgroundAnalysisEnabled,
  threatNotificationsEnabled, inPageWarningsEnabled, interfaceLanguage
  (en/es/null si no hay valor admitido guardado), historyEnabled,
  historyRetentionDays (0, 7, 30 o 90).
- history: origin (HTTP/S canónico), checkedAt (milisegundos Unix),
  prediction (not_flagged/potential_phishing), score (0–1).

El idioma se lee de la clave localStorage del detector de idioma del
popup; no se consulta una clave obsoleta ni se exporta localStorage
completo. Se exporta el valor persistido de las preferencias, no una declaración
de que el navegador haya concedido permisos. No se solicitan permisos.
El historial se obtiene por el IPC existente para el popup regular
y utiliza el parser canónico: máximo 50, deduplicación, orden reciente,
retención vigente y eliminación de filas inválidas. Los orígenes
no incluyen rutas, query, fragmentos ni credenciales de URL.

La reconstrucción usa únicamente campos explícitos. No exporta IDs de
registro/pestaña/ventana, versión del modelo, respuestas crudas, caché,
breaker, diagnósticos, contenido de páginas, permisos, tokens, cookies,
credenciales ni claves arbitrarias de storage.

Si el registro de historial está desactivado se pueden exportar las
entradas existentes; desactivar el registro no equivale a borrar datos.
La exportación es una instantánea de lecturas sucesivas, no una
transacción atómica entre distintos tipos de almacenamiento. Si se
modifican datos en otra ventana durante el proceso, el documento puede
reflejar el estado de cada lectura. No constituye una copia del perfil
del navegador ni de datos mantenidos fuera de esta extensión.

## Aislamiento y manejo de errores

Se verifica la pestaña/ventana activa regular antes del acceso, al
terminar el IPC de historial, al terminar la lectura acotada de
preferencias y justo antes de solicitar el archivo se comprueba la
vigencia del intento. El background mantiene sus comprobaciones de
remitente y contexto para el IPC de historial. No se añade un comando
IPC ni se modifica el manifiesto.

StorageDeadline limita la preparación de la instantánea a un segundo
y mantiene el fence de la operación pendiente hasta que termine.
Si hay rechazo, timeout, cierre del popup o cambio de contexto no se
solicita un archivo parcial. Una respuesta tardía no puede iniciar
otra lectura ni una descarga. Se permite reintento explícito una vez
liberado el fence. La UI impide el doble clic y deshabilita el control
durante guardados de preferencias o mutaciones de historial propias.

El exportador no escribe datos ni llama al backend. El servicio de
lectura de historial ya existente puede realizar su migración/reparación
canónica, incluida la eliminación de registros vencidos. No se cambia
ese comportamiento. Se usa un Blob JSON local, un enlace con atributo
download y una URL de objeto temporal (liberada mediante temporizador
o al destruir el documento); no se añade permiso downloads. El
comportamiento real del navegador y del selector de archivos queda
pendiente de comprobación.

## Validación

25 nuevas pruebas sintéticas: esquema cerrado, valores por defecto,
idioma, historial desactivado, URLs inválidas, clasificación y score,
retención, límite y deduplicación, datos no válidos, contexto regular,
privado/desconocido, cambio de contexto, cierre del popup, fallos de
lectura, descarga, concurrencia, timeout, llegada tardía y reintento.

Suite esperada: 887 tests en 52 archivos. Se mantienen los gate de
resiliencia, permisos, privacidad, aislamiento, build, assets,
localización, rendimiento y estabilidad de las fases anteriores.
Baseline PRIV-007: Chrome 626317 B, Firefox 626434 B, JS 418305 B,
inicio del popup 337582 B. No se elevan los presupuestos.

Aceptación pendiente en Chromium y Firefox con fixture local:
- exportar con historial vacío/lleno y registro desactivado;
- confirmar formato, nombre, descarga efectiva y que no hubo requests
  extra del exportador al backend;
- verificar orígenes sin ruta ni query, preferencias y retención;
- cancelar el diálogo de descarga y comprobar que la UI no declara
  guardado confirmado;
- comprobar indisponibilidad en privado, cambio de pestaña y error;
- verificar que exportar no borra el historial ni modifica preferencias.
Usar exclusivamente datos de prueba y no adjuntar exportaciones reales
a evidencias, issues ni repositorios.

Apply/Validate no realizan commit, push ni merge.
