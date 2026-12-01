# Recordatorios programados

Ejecutar `supabase/migrations/089_scheduled_reminders.sql` antes de publicar el cambio.
En Inicio, junto a Notas, **Programar recordatorio** permite crear avisos con titulo,
fecha del primer aviso, detalle opcional y repeticion: una vez o cada N dias,
semanas, meses o años (intervalo de 1 a 365). Desde la misma ventana se editan o
eliminan; eliminar los archiva y conserva la auditoria.

Los avisos aparecen dentro del sistema en todas sus secciones, al llegar la fecha,
y siguen pendientes hasta completarlos o posponerlos. No envian correos ni avisos
fuera de la aplicacion y no requieren cron ni servicios externos.

- Posponer hasta mañana guarda el siguiente dia calendario de Argentina; no vuelve
  a aparecer ese mismo dia al cambiar de seccion, recargar o usar otro dispositivo.
- Completar un aviso unico lo termina. En uno repetitivo, programa la primera fecha
  futura respecto de hoy, manteniendo la secuencia desde la fecha inicial. No crea
  una cola de avisos atrasados ni cambia la frecuencia por completar tarde.
- Los meses cortos ajustan al ultimo dia sin perder el dia inicial: 31/01, 28/02,
  31/03. Una repeticion anual desde el 29/02 vuelve al 29 cuando el año es bisiesto.
- Posponer no avanza la ocurrencia: si se cruza un mes o año, el aviso permanece
  pospuesto hasta mañana y vuelve a mostrarse entonces.
- Editar solo titulo o detalle conserva el estado. Cambiar fecha o repeticion
  reinicia la programacion desde la fecha elegida, como indica el formulario.

El recordatorio fijo **Pagar Santiago** sigue con su implementacion de la migracion
087 y sus estados mensuales existentes. Se muestra como Automatico en el administrador;
no se puede editar o eliminar desde los recordatorios personalizados.

Todos los estados se comparten por organizacion. Lectura para miembros activos;
escrituras para owner/admin/editor, exclusivamente por RPC. Viewer ve los avisos
y la lista sin acciones. RLS y validaciones en PostgreSQL protegen el acceso real.

Las operaciones tienen bloqueo por organizacion, control de revision para editar,
auditoria e idempotencia en reintentos. Una accion vieja no puede reabrir una
ocurrencia completada. Las lecturas no generan ni modifican registros.

El proveedor global actualiza al entrar, recuperar foco, cambiar el dia de Argentina,
recibir Realtime y cada minuto con la pagina visible. Descarta lecturas anteriores
a una mutacion y libera suscripciones y timers al salir. Los recordatorios nunca
crean movimientos de dinero, pagos, stock ni notas de calendario.
