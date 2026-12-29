# Bot de sorteos para Discord

Bot en TypeScript con Discord.js, PostgreSQL y Prisma ORM. La base está fuera del hosting del bot y conserva los sorteos, pesos e historiales entre despliegues.

## Funciones

- `/sorteo crear`: nombre, premios, duración en minutos, número de ganadores, tipo con o sin peso, canal y repartidor opcionales. Requiere el rol **SORTEOS**.
- `/sorteo cerrar id`: cierre anticipado desde el canal del sorteo. Requiere ser su creador y conservar el rol **SORTEOS**.
- Botones para entrar, salir, ver participantes y ver las posibilidades. Las respuestas a estos botones son privadas.
- `/historial`: tabla paginada del canal actual con participaciones, victorias y ratio de sorteos **con peso**. Usa el nombre actual del perfil en el servidor cuando está disponible.
- El mensaje principal muestra el número consecutivo del sorteo en su canal, participantes y tiempo restante. Discord actualiza el tiempo relativo automáticamente. Al cerrar, el bot publica los ganadores y permite al repartidor, o al creador si no hay repartidor, marcar premios entregados.

Cada usuario empieza con peso 1 por canal. Al cerrar un sorteo con peso, el peso de cada participante que no ganó sube 1; el de cada ganador vuelve a 1. Los sorteos sin peso no alteran pesos ni historial. Los ganadores se eligen sin repetición con `crypto.randomInt` sobre intervalos de peso multiplicado por 10.

## Instalación local

1. Usa Node.js 22.12 o superior y crea una aplicación con bot en el [Discord Developer Portal](https://discord.com/developers/applications).
2. Invita al bot con los scopes `bot` y `applications.commands`, y permisos para ver canales, enviar mensajes, insertar enlaces y leer historial de mensajes. Crea el rol **SORTEOS** para quienes administrarán sorteos.
3. Copia `.env.example` a `.env.local` y completa `DISCORD_TOKEN`, `DISCORD_CLIENT_ID` y `DATABASE_URL`. `DISCORD_GUILD_ID` es opcional y registra comandos solo en ese servidor de prueba. Si usas Prisma Postgres, agrega `DIRECT_URL` para las migraciones; si no la defines, el proyecto cambia automáticamente el host `pooled.db.prisma.io` por `db.prisma.io` al migrar.
4. Ejecuta `npm ci`, `npm run db:deploy` y `npm start`.

`npm start` ejecuta `index.js`: genera el cliente Prisma, aplica migraciones pendientes, compila TypeScript e inicia el bot. `npm run build` solo genera el cliente y compila. `npm test` ejecuta pruebas sin tocar la base de producción. Las pruebas de integración necesitan una base separada configurada con `TEST_DATABASE_URL` y el esquema ya aplicado.

## Hosting

En Pella o Cybrancee, configura el runtime **NodeJS**, Node.js 22.12 o superior, archivo principal `index.js` y las variables `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DATABASE_URL` y, si corresponde, `DIRECT_URL`. Sin `DISCORD_GUILD_ID`, los comandos se registran globalmente para todos los servidores que hayan instalado el bot. Sube la raíz del repositorio, incluidos `prisma/`, `prisma.config.ts`, `src/`, `package.json`, `package-lock.json`, `tsconfig.json` e `index.js`. El cliente generado y `dist/` se crean al iniciar.

Solo debe haber una instancia del bot conectada con el mismo token durante la transición desde local al hosting. Los datos viven en PostgreSQL; administra los respaldos desde el proveedor de la base. El bot revisa sorteos vencidos y avisos pendientes con una consulta cada minuto, además de las consultas originadas por comandos y botones.
