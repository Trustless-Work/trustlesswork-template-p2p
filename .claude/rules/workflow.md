# Forma de trabajo (trustlesswork-template-p2p)

Complementa `AGENTS.md` y `CLAUDE.md`, que ganan si algo choca. Los comandos
propios del repo están en `local-checks.md`.

## 1. Un worktree por tarea

- Cada tarea va en su propio worktree, creado desde `develop`, nunca en el
  checkout principal. La rama sigue Spec Kit: `<NNN>-<slug>`, donde `NNN` es el
  siguiente número libre en `specs/` (`docs/<slug>` o `fix/<slug>` si no es una
  feature):
  ```bash
  git fetch origin
  git worktree add ../trustlesswork-template-p2p-<slug> -b <NNN>-<slug> origin/develop
  cd ../trustlesswork-template-p2p-<slug> && cp ../trustlesswork-template-p2p/.env .env && pnpm install
  ```
  Ejemplo: `templates/trustlesswork-template-p2p-order-chat` en la rama
  `005-order-chat`.
- Los comandos `/speckit.*` se corren **dentro del worktree**, así
  `specs/<NNN>-<slug>/` queda en la rama de la tarea.
- Todas las lecturas y ediciones de la tarea se hacen con la ruta absoluta del
  worktree. A un sub-agente pasale esa ruta explícitamente.
- Al terminar, comprobá que el checkout principal sigue limpio
  (`git -C ../trustlesswork-template-p2p status --short` sin cambios tuyos). Si
  algo se filtró ahí, movelo al worktree y limpiá el principal.
- Los PRs van contra `develop`. `main` es la versión publicada del template:
  nunca se trabaja ni se hace push ahí.

## 2. Pruebas E2E reales

- **Las pruebas unitarias pueden usar mocks. La prueba E2E no:** corre el
  flujo completo en local, con la app levantada (`docker compose up` o
  `pnpm dev`), contra la base y el storage locales de `compose.yaml` y los
  servicios externos en su modo de prueba: Stellar **testnet**, Trustless Work
  beta (`https://beta.api.trustlesswork.com`) y Cavos `development`.
- **Antes de escribir en cualquier base o servicio**, comprobá que el `.env`
  activo es local y testnet. El script está en `local-checks.md`. Si falla,
  parás y avisás. Mainnet no está soportado (`docs/guides/setup.md` §7).
- Recorré el flujo como un usuario: abrí la app en el navegador, usá la UI y
  verificá que quedó lo que tenía que quedar (en la base, en el storage o en
  el escrow on-chain, según la feature). Si no se ejercitó el camino real, no
  digas que "funciona".
- Ponele a los datos de prueba un nombre que se reconozca (por ejemplo, el
  prefijo `e2e-<slug>`) y anotalos en el reporte, con los IDs de escrow y
  hashes de transacción si los hay. Al final se borran o quedan identificados.
- Si algo externo bloquea la prueba (falta un valor en el `.env`, una key
  vencida, la API beta caída, testnet reseteado, un origin sin registrar en
  Cavos), decilo de una con el error exacto y aclarás qué quedó sin probar. No
  lo tapes con mocks.

## 3. CI en local antes de entregar

- Antes de decir que algo está listo, corré en local **todo lo que corre CI**
  (`.github/workflows/ci.yml`; lista exacta en `local-checks.md`).
- Reportá números reales: tests pasados, fallados y saltados; errores de lint y
  de typecheck; resultado del build.
- Nunca entregues algo en rojo. Si un check falla y no es por tu cambio,
  decilo con el output.
- No edites el CI ni la config de lint, TypeScript o Vitest solo para que pase.

## 3a. Tests unitarios

- Toda lógica nueva entra con sus tests en el mismo PR, co-ubicados
  (`foo.ts` → `foo.test.ts`), según `.cursor/rules/TESTS.mdc`: cada transición
  y regla `BR-xx` en `src/domain/`, permisos por actor en `src/app/api/`,
  schemas, parsers y servicios. Los E2E no reemplazan a los unitarios.
- Cada test nuevo tiene que fallar sin el cambio (`AGENTS.md` §4).
- Probá el comportamiento y los casos borde (transiciones prohibidas,
  permisos, límites de tiempo), no líneas sueltas.

## 3b. Code review antes de entregar

- Al terminar cada implementación, antes del reporte, revisá todo el diff de la
  tarea contra `.cursor/rules/` (en especial `DESIGN_SYSTEM`,
  `FEATURE_BOUNDARIES`, `BFF_SECURITY`, `P2P_DOMAIN`) y con las skills que
  apliquen: `vercel-react-best-practices` para TSX, `web-design-guidelines`
  para UI y `security-audit` si toca BFF, escrow, wallets o secretos.
- Arreglá lo que sea un bug real y volvé a correr el gate del §3. Lo que no se
  arregle va en `PR.md` con el porqué.

## 4. Carpeta de reporte

Cada tarea tiene su carpeta **fuera del repo**, al lado de los worktrees:
`templates/reports/<slug>/` (`../reports/<slug>/` desde el repo).

| Archivo | Para qué |
| --- | --- |
| `PR.md` | Cuerpo del PR, listo para pegar: resumen, cambios por área, cómo se probó (con números), capturas, checks, riesgos y notas, y follow-ups. Enlaza el issue y `specs/<NNN>-<slug>/`. Sin footer de IA. |
| `demo-local.md` | Guía paso a paso para re-probar en local: qué levantar, qué variables del `.env` hacen falta, qué tocar, qué debería verse. Comandos copiables. |
| `harness/` | Scripts de verificación: queries a la base, llamadas a la API de la app o de Trustless Work. Solo lectura, salvo que se diga lo contrario. Abortan si el `.env` no pasa el check de `local-checks.md`. |
| `screenshots/` | Capturas del E2E (ver §5). |
| `commit.sh` | Hace los commits de la tarea (ver §6). |
| `pr-comment-*.md` | Respuestas a cada ronda de code review: qué se arregló, qué no y por qué, y qué queda para otro issue. |

`PR.md` y `demo-local.md` se actualizan con cada cambio. Siempre reflejan el
código final.

## 5. Capturas

- Todo cambio visible en la UI lleva capturas tomadas durante el E2E. Si
  aplica, son de antes y después, en desktop y en mobile (~390px), y en modo
  claro y oscuro.
- Se guardan en `reports/<slug>/screenshots/NN-descripcion.png` y se referencian
  en `PR.md` con una línea de qué muestra cada una, para arrastrarlas al PR en
  GitHub.
- En los cambios de API sin UI, la "captura" es el request y el response reales
  (curl más JSON recortado, sin keys ni secretos) dentro de `PR.md`.

## 6. Commits y PR

- Nunca hagas commit, push ni PR sin que te lo pidan (`AGENTS.md` §7). Lo que
  sí hacés es dejar listo el `commit.sh`, que:
  - Valida la rama (`test "$(git branch --show-current)" = "<rama>"`) y entra
    al worktree.
  - Agrega los archivos **por nombre**, nunca con `git add -A`.
  - Usa Conventional Commits: `type(scope): subject`, imperativo, ≤72
    caracteres (`feat:`, `fix:`, `chore:`, `docs:`, `test:`).
  - Al final imprime `git status`, el log con la firma y el comando de push.
- **Ningún commit ni PR lleva co-autor de IA ni footer de "generado con".**
- Si cambian los docs, van en un commit `docs:` aparte, contra el código final.
- Si hay que rebasear, se rebasea sobre `origin/develop` y el push va con
  `--force-with-lease`. Solo en ramas de la tarea, nunca en compartidas.
- Link para el resumen:
  `https://github.com/Trustless-Work/trustlesswork-template-p2p/compare/develop...<rama>`.

## 7. Docs al día

Si un cambio modifica algo descrito en `docs/`, en el `README.md`, en
`AGENTS.md` o en `.env.example`, se actualiza en el mismo PR. Si cambia el
alcance, se vuelve a `spec.md` antes que al código.

## 8. Comunicación

- Nunca te quedes callado. Si algo tarda, mandá una línea de en qué estás. Si
  algo falla, decilo de inmediato con el error exacto. No reintentes más de una
  vez sin avisar.
- No prometas "te aviso cuando termine": o lo hacés ahora, o lo dejás claro
  como pendiente.
- Al cerrar una tarea, el resumen siempre lleva (es la excepción al "no summary"
  de `CLAUDE.md`):
  1. Qué cambió (archivos y una línea de cada uno).
  2. Cómo se probó: E2E (qué flujo, contra qué servicios) y checks (con
     números).
  3. Qué **no** se pudo verificar y por qué.
  4. Rama, worktree y carpeta del reporte.
  5. Los pasos exactos para el revisor, en orden: re-probar, `commit.sh`, push,
     PR contra `develop`.
