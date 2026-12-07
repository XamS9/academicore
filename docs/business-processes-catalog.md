# Catalogo de Procesos de Negocio — Academicore

Este documento lista todos los procesos de negocio que maneja el sistema, organizados por categoria.

---

## Procesos Basicos

### 1. Gestion de Evaluaciones y Calificaciones

1.1 Definicion de evaluaciones por materia
1.2 Registro de calificaciones
1.3 Modificacion de calificaciones
1.4 Calculo de promedios
1.5 Consulta de calificaciones

### 2. Gestion de la Estructura Academica

2.1 Registro de carreras
2.2 Registro de materias
2.3 Asignacion de materias a carreras
2.4 Creacion de grupos o secciones
2.5 Asignacion de docentes a grupos

### 3. Proceso de Inscripcion Academica

3.1 Consulta de la oferta academica
3.2 Inscripcion de alumnos a materias
3.3 Validacion de cupos disponibles
3.4 Validacion de prerrequisitos
3.5 Cancelacion o modificacion de inscripcion

### 4. Gestion de Aulas

4.1 Registro de aulas
4.2 Actualizacion de informacion de aulas
4.3 Asignacion de aulas a grupos academicos
4.4 Liberacion de aulas asignadas
4.5 Consulta de disponibilidad de aulas

### 5. Gestion de Usuarios

5.1 Registro de usuarios
5.2 Autenticacion de usuarios
5.3 Asignacion de roles
5.4 Actualizacion de informacion de usuarios
5.5 Desactivacion de usuarios

### 6. Gestion de Periodos Academicos

6.1 Registro de periodos academicos
6.2 Actualizacion de periodos academicos
6.3 Apertura y cierre de inscripciones
6.4 Consulta de periodo activo
6.5 Activacion y desactivacion de periodos

### 7. Gestion de Estudiantes

7.1 Registro de estudiantes
7.2 Consulta de informacion de estudiantes
7.3 Actualizacion de datos del estudiante
7.4 Seguimiento del estado academico
7.5 Baja de estudiantes

### 8. Gestion de Docentes

8.1 Registro de docentes
8.2 Consulta de informacion de docentes
8.3 Actualizacion de datos del docente
8.4 Consulta de grupos asignados
8.5 Baja de docentes

---

## Procesos Extendidos

### 1. Consulta y Seguimiento del Historial Academico

1.1 Consulta del historial academico del alumno
1.2 Visualizacion de materias cursadas
1.3 Visualizacion de materias aprobadas y reprobadas
1.4 Consulta de promedios por periodo academico
1.5 Consulta del estado academico del alumno

### 2. Generacion de Reportes Academicos

2.1 Generacion de reporte de calificaciones por materia
2.2 Generacion de reporte de alumnos inscritos por grupo
2.3 Generacion de kardex academico
2.4 Exportacion de reportes en formato digital

### 3. Gestion de Contenido de Cursos

3.1 Creacion de temas por grupo
3.2 Organizacion y reordenamiento de temas
3.3 Registro de materiales de estudio
3.4 Actualizacion de contenido
3.5 Eliminacion de contenido

---

## Procesos Adicionales

### 1. Gestion de Certificaciones Academicas

1.1 Definicion de criterios para certificacion
1.2 Generacion de certificaciones academicas
1.3 Asociacion de certificaciones al historial del alumno
1.4 Emision de certificados digitales
1.5 Consulta y validacion de certificados por terceros

### 2. Configuracion del Sistema

2.1 Consulta de parametros del sistema
2.2 Actualizacion de parametros academicos
2.3 Configuracion de nota minima aprobatoria
2.4 Configuracion de limites de inscripcion
2.5 Configuracion de umbrales academicos

### 3. Registro de Auditoria

3.1 Registro automatico de acciones del sistema
3.2 Consulta de registros de auditoria
3.3 Consulta de historial por entidad
3.4 Filtrado de registros por tipo de entidad

### 4. Notificaciones en Aplicacion

4.1 Creacion automatica de notificaciones por eventos del sistema
4.2 Consulta de notificaciones del usuario
4.3 Consulta de conteo de notificaciones no leidas
4.4 Marcado de notificacion como leida
4.5 Marcado masivo de todas las notificaciones como leidas
4.6 Integracion con inscripciones, calificaciones, pagos, anuncios y certificaciones

### 5. Gestion de Pagos (Simulado)

5.1 Registro de conceptos de cobro
5.2 Actualizacion de conceptos de cobro
5.3 Asignacion de cargos a estudiantes (individual y masivo)
5.4 Consulta de cargos pendientes del estudiante
5.5 Procesamiento de pago simulado con generacion de referencia
5.6 Consulta de historial de pagos

### 6. Auto-Inscripcion de Estudiantes

6.1 Consulta de grupos disponibles para la carrera del estudiante
6.2 Inscripcion del estudiante a grupo disponible
6.3 Validacion de prerrequisitos y cupo (via procedimiento almacenado)
6.4 Notificacion automatica de inscripcion confirmada

### 7. Gestion de Anuncios

7.1 Creacion de anuncios con audiencia segmentada (todos, carrera, grupo)
7.2 Consulta de anuncios relevantes para el usuario
7.3 Actualizacion de anuncios
7.4 Eliminacion de anuncios
7.5 Distribucion automatica de notificaciones a usuarios objetivo

### 8. Calendario Academico

8.1 Registro de eventos del calendario (dias festivos, semana de examenes, fechas limite)
8.2 Consulta de eventos por periodo academico
8.3 Consulta de proximos eventos
8.4 Actualizacion de eventos
8.5 Eliminacion de eventos

### 9. Reportes y Analiticas

9.1 Consulta de estadisticas de inscripcion por periodo
9.2 Consulta de aprobados y reprobados por periodo
9.3 Consulta de tendencia de promedio general por periodo
9.4 Consulta de estudiantes en riesgo academico
9.5 Resumen ejecutivo para dashboard administrativo

### 10. Alerta Temprana Academica (SATA)

10.1 Evaluacion del riesgo de reprobar cada materia al registrar una calificacion
10.2 Reevaluacion de un periodo completo o de una carrera
10.3 Apertura, reapertura, resolucion y vencimiento de alertas
10.4 Aviso al docente del grupo y a los coordinadores de la carrera
10.5 Registro de intervenciones del coordinador
10.6 Consulta del riesgo del grupo (docente) y bandeja de alertas (coordinador)
10.7 Entrenamiento, validacion y activacion del modelo predictivo
10.8 Parametros de riesgo y asignacion de coordinadores a carreras
