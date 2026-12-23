# Data Model: Project Foundation (F-00)

No persistence. Two vocabularies:

## Domain (`src/domain/`)

| Name | Values | Source |
| --- | --- | --- |
| `ORDER_STATES` / `OrderState` | `CREATED`, `IN_CUSTODY`, `PAYMENT_MARKED`, `IN_DISPUTE`, `COMPLETED`, `CANCELLED` | business-context §5 |
| `ACTORS` / `Actor` | `buyer`, `seller`, `arbiter`, `platform` | business-context §2 |
| `ORDER_ROLES` / `OrderRole` | `buyer`, `seller` (the parties) | business-context §2 |
| `OFFER_DIRECTIONS` / `OfferDirection` | `SELL`, `BUY` | `OD-B10` |

Transitions and guards are F-03.

## Branded primitives (`src/types/primitives.ts`)

Each has a type guard. Guards check **format only**: Stellar checksums are verified where the
Stellar SDK is available (F-04).

| Type | Format |
| --- | --- |
| `EntityId` | UUID v7 (`docs/engineering/data-model.md`) |
| `IsoDateTimeString` | ISO 8601 UTC, as `Date.prototype.toISOString()` |
| `StellarAccountAddress` | `G` + 55 base32 characters |
| `StellarContractAddress` | `C` + 55 base32 characters |
| `TransactionHash` | 64 lowercase hex characters |
| `DecimalAmount` | Non-negative decimal string, up to 13 integer and 7 fraction digits (`Decimal(20,7)`) |

## Configuration

| Variable | Side | Rule |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | client | required `http(s)` URL |
| `NEXT_PUBLIC_STELLAR_NETWORK` | client | required, exactly `testnet` (`OD-T08`) |
| `NODE_ENV` | server | `development`, `test` or `production`; set by the tooling |
