# BVR-006 — Privacy & History Integrity

Base: `d075c7e5ebf37facac9481337a1144eac5d0eb66` (BVR-005).
Rama: `feature/resilience-hardening`.

Esta fase incorpora 20 tests de integración deterministas sobre las funciones
existentes. No modifica la extensión ni sus permisos, el backend, el modelo
de IA o los datos de entrenamiento. No realiza solicitudes a sitios externos:
las respuestas HTTP y el almacenamiento están simulados y los dominios son
sintéticos bajo example.test.

## Contrato de privacidad observado

- El cliente envía únicamente el origen HTTP(S) normalizado a la API local,
  no credenciales, rutas, parámetros de consulta ni fragmentos de la URL.
  El origen incluye esquema, hostname y puerto no predeterminado; por tanto,
  no es un dato anónimo. La API puede conocer el dominio analizado.
- Únicamente se conserva la clasificación necesaria en la caché. Los
  registros nuevos de historial tienen ID, origen, hostname, fecha,
  predicción, puntuación y versión de modelo. No se guarda la URL completa.
- El historial es un opt-in independiente que requiere consentimiento previo.
  El servicio serializa escrituras, limita el historial a 50 entradas y
  coalesce clasificaciones equivalentes según su ventana de deduplicación.
- Desactivar guardar historial impide nuevas anotaciones; no elimina las
  entradas existentes. Borrar historial y eliminar individualmente son
  operaciones distintas. Limpiar historial tampoco equivale a borrar la
  caché de sesión del navegador ni los datos del backend.
- El coordinador de una petición aislada no comparte observador de historial
  ni caché con el coordinador regular. El acceso a historial comprueba el
  contexto de pestaña regular. Se prueba esta lógica en memoria, no la
  frontera real del navegador privado.

## Matriz de los 20 tests

| ID | Invariante |
| --- | --- |
| PH01 | Normalización de origen y protocolos admitidos |
| PH02 | Cuerpo HTTP mínimo y respuesta permitida |
| PH03 | Rechazo de respuesta con origen distinto |
| PH04 | Error IPC sin detalles crudos |
| PH05 | Consentimiento anterior a análisis |
| PH06 | Esquema mínimo exacto de registros nuevos |
| PH07 | Ocho consumidores, un análisis y un registro |
| PH08 | Caché por origen sin duplicados ni mezcla de hosts |
| PH09 | Retención máxima y descarte del más antiguo |
| PH10 | Borrado e invalidación de generaciones anteriores |
| PH11 | Eliminación individual y persistencia |
| PH12 | Denegación de lectura y recuperación de escritura |
| PH13 | Suspensión tras fallo al persistir consentimiento |
| PH14 | Desactivación y reactivación sin grabaciones antiguas |
| PH15 | Descarte de registros inválidos y deduplicación |
| PH16 | Caché de sesión separada, restauración y borrado |
| PH17 | Coordinador aislado sin historial compartido |
| PH18 | Denegación de historial en contexto privado o ausente |
| PH19 | Cambio de contexto durante lectura |
| PH20 | Sincronización de historial y descarte de lecturas tardías |

Los tests emplean el cliente de API real, servicios de caché, historial y
sincronización reales, con transporte y almacenamiento en memoria.
No se inspeccionan datos personales ni perfiles del usuario.

## Limitaciones y asuntos abiertos antes de publicar

1. **Datos históricos preexistentes:** por inspección del código,
   `parseHistoryEntries` valida los campos conocidos pero no reconstruye cada
   objeto según una lista cerrada de propiedades. Los registros nuevos sí
   tienen un esquema mínimo. Conviene añadir saneamiento de registros antiguos
   y una política de migración/persistencia controlada antes de declarar
   completada toda la minimización. PH15 verifica descarte de registros
   inválidos, no eliminación de propiedades extra de objetos válidos.
2. El cierre y la reactivación de un background real, el aislamiento de modo
   privado en Chromium y Firefox, y el flujo visual de borrado y permisos
   siguen pendientes. Las pruebas BVR-004 aplazadas deben ejecutarse.
3. No se auditan registros ni retención del backend, infraestructura del
   navegador, sincronización externa, datos de otras extensiones o limpieza
   forense. Este preflight no certifica anonimato ni eliminación física.
4. Si el usuario desactiva el historial, los registros previos permanecen
   hasta una eliminación explícita. Debe mantenerse clara esa diferencia
   en la interfaz.

Las limitaciones documentadas no se consideran pruebas realizadas ni PASS
de aceptación final.

## Aplicación y validación

Ejecutar desde la raíz del repositorio:
`Apply-BVR-006.ps1` y `Validate-BVR-006.ps1` desde el directorio extraído.
No se sobrescriben archivos ni se realizan commits/push/merge automáticamente.

El preflight exige **737/737 tests en 45 archivos** (717 anteriores más 20),
los self-tests BVR-001 a BVR-005, TypeScript, ESLint, ambos builds, auditoría
exacta de permisos, assets y benchmark con tamaños idénticos a RES-010.
Conserva el reporte Vitest, los SHA-256 de los manifiestos y el reporte de
rendimiento bajo la ruta temporal de evidencia.

Para repetir solamente las pruebas nuevas:

```powershell
bun run test:run tests/integration/browserPrivacyHistory.test.ts
```

No declarar una auditoría de privacidad integral ni hacer merge a develop
solo porque el preflight automatizado termine correctamente.
