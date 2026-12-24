import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const ORDER_WRITES =
  "/^(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)$/";
const ONLY_ORDER_WRITER =
  "Only src/server/order-transitions.ts writes orders and their history (BR-16).";

// Escrow helpers of the Cavos kit call the contract directly, outside the adapter.
const CAVOS_ESCROW_EXPORTS = [
  "TrustlessWorkEscrow",
  "deployEscrow",
  "buildEscrowScVal",
  "EscrowInput",
  "EscrowState",
  "MilestoneInput",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["**/*.{js,mjs,ts,tsx}"],
    ignores: ["src/lib/env/*-env-schema.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message: "Read configuration from src/lib/env (ENV.mdc).",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...["process", "node:process"].map((name) => ({
              name,
              importNames: ["env"],
              message: "Read configuration from src/lib/env (ENV.mdc).",
            })),
            {
              name: "@cavos/kit",
              importNames: CAVOS_ESCROW_EXPORTS,
              message:
                "Escrows go through src/lib/trustless-work (escrow-integration.md §9).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/domain/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!@/types(/|$)|\\./)",
              message: "src/domain imports only src/types (architecture.md §5).",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: [
      "src/server/order-transitions.ts",
      "**/*.test.{ts,tsx}",
      "src/**/testing/**",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: `CallExpression[callee.property.name=${ORDER_WRITES}][callee.object.property.name=/^(order|orderTransition)$/]`,
          message: ONLY_ORDER_WRITER,
        },
        {
          // A write through a relation, for example `offer.update({ data: { orders: { … } } })`.
          selector: `Property[key.name=/^(orders|ordersAsBuyer|ordersAsSeller|transitions)$/] > ObjectExpression > Property[key.name=/^(create|createMany|connectOrCreate|update|updateMany|upsert|set|delete|deleteMany)$/]`,
          message: ONLY_ORDER_WRITER,
        },
        {
          selector:
            "TemplateElement[value.raw=/(UPDATE|INTO)\\s+\"(Order|OrderTransition)\"/i]",
          message: ONLY_ORDER_WRITER,
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Prisma client:
    "src/generated/**",
    // Agent skills, SDD tooling, and editor metadata:
    ".agents/**",
    ".claude/**",
    ".cursor/**",
    ".specify/**",
  ]),
]);

export default eslintConfig;
