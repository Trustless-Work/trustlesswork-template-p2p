# Checks locales y entorno: trustlesswork-template-p2p

Complementa `workflow.md` con los comandos de este repo (Next.js 16, React 19,
Vitest, pnpm). Referencia completa: `docs/guides/setup.md`.

## Toolchain

Node 22 (el de CI y `Dockerfile.dev`) y pnpm 11.9 (`packageManager`). Si el pnpm
global es otro, usá `npx -y pnpm@11.9.0 <comando>`. `./scripts/setup.sh` instala
el resto del tooling y es opcional.

## Infraestructura local (Docker)

```bash
cp .env.example .env                # una vez; completá los "FILL IN" que la tarea necesite
docker compose up                   # app (:3000) + Postgres 17 (:5432) + S3 mock (:9090)
docker compose exec app <comando>   # cualquier comando de abajo, dentro del contenedor
docker compose down -v              # empezar de cero (borra los datos locales)
```

Sin Docker: `pnpm dev`, con `DATABASE_URL` y `S3_ENDPOINT` del `.env` apuntando
a `localhost`.

El nombre del proyecto en `compose.yaml` es fijo (`trustlesswork-p2p`) y los
puertos también: solo un worktree a la vez puede tener el stack levantado.
Pará el anterior (`docker compose down`) antes de levantar otro.

## Gate antes de entregar (lo mismo que corre CI)

```bash
pnpm install --frozen-lockfile
pnpm lint
pnpm typecheck
pnpm test
pnpm test:db   # necesita el Postgres local levantado
pnpm build
```

En el resumen van los seis resultados. `pnpm build` necesita las variables
que CI define como placeholders en `.github/workflows/ci.yml`.

## Levantar el E2E a mano

- App en `http://localhost:3000` (siempre `localhost`: es el origin registrado
  en Cavos).
- Las features llegan por fases (`docs/product/feature-map.md`); usá solo los
  comandos que ya existan en `package.json`. Los planeados están en
  `docs/guides/setup.md` §6 (`wallets:create` en F-04,
  `jobs:dev` y `webhooks:test` en F-13).
- Base: `docker compose exec db psql -U p2p -d p2p`. Escrows y transacciones:
  verificalos en testnet (Stellar Expert o la API de Trustless Work), sin
  imprimir la API key.
- Webhooks reales: `docs/guides/setup.md` §5 (túnel + Backoffice). Sin túnel,
  `pnpm webhooks:test` cuando exista.

## Migraciones (Prisma 7, desde F-09)

- Contra la base local, `pnpm db:migrate`. Revisá el SQL generado antes de
  commitear. En entornos desplegados solo `pnpm db:deploy`.
- Nunca resetees ni dropees una base compartida para arreglar una migración.
- Antes de migrar, corré el check de abajo.

## El .env es local y testnet

Correlo antes de cualquier escritura, migración o llamada que cree escrows.
Imprime solo OK o los nombres de las variables que fallan, nunca los valores:

```bash
node -e '
const env=Object.fromEntries(require("fs").readFileSync(".env","utf8").split("\n")
  .filter(l=>/^[A-Z0-9_]+=/.test(l))
  .map(l=>{const i=l.indexOf("=");return [l.slice(0,i),l.slice(i+1).trim().replace(/^["\x27]|["\x27]$/g,"")]}));
const host=u=>{try{return new URL(u).hostname}catch{return "?"}};
const local=u=>!u||["localhost","127.0.0.1","db","storage"].includes(host(u));
const bad=[];
if(env.NEXT_PUBLIC_STELLAR_NETWORK!=="testnet")bad.push("NEXT_PUBLIC_STELLAR_NETWORK");
if(!local(env.DATABASE_URL))bad.push("DATABASE_URL");
if(!local(env.S3_ENDPOINT))bad.push("S3_ENDPOINT");
if(env.TRUSTLESS_WORK_API_URL&&host(env.TRUSTLESS_WORK_API_URL)!=="beta.api.trustlesswork.com")bad.push("TRUSTLESS_WORK_API_URL");
console.log(bad.length?"NO LOCAL/TESTNET: "+bad.join(", "):"OK (local + testnet)");process.exit(bad.length?1:0)'
```
