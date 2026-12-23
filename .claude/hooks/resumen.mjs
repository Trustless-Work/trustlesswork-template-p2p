#!/usr/bin/env node
// Stop hook: al terminar una tarea que editó archivos, pide a Claude el resumen de cierre
// (.claude/rules/workflow.md §8).
import { readFileSync } from "node:fs"

const EDIT_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"])

const REASON = `Antes de terminar, escribe un resumen final MUY conciso en español con este formato exacto:

**Resumen:** <una sola línea con lo que se hizo>

**Cambios:**
- <archivo o área + qué cambió>
- (máximo 6 viñetas, una línea cada una)

**Verificación:** <E2E corrido (flujo y servicios) y resultados de pnpm lint, typecheck, test y build con números; "no corrido" si no se corrió>

**Sin verificar:** <solo si algo quedó sin probar y por qué; omite esta línea si no hay nada>

**Siguiente paso:** <solo si aplica: rama, worktree, carpeta del reporte y pasos para el revisor; omite esta línea si no hay nada>

Sin introducciones ni repetir detalles ya dichos. No hagas más llamadas a herramientas.`

function isRealPrompt(entry) {
  if (entry.type !== "user") return false
  const content = entry.message?.content
  if (typeof content === "string") return true
  if (Array.isArray(content)) return !content.some((b) => b?.type === "tool_result")
  return false
}

function editedFiles(entry) {
  if (entry.type !== "assistant") return false
  const content = entry.message?.content
  return Array.isArray(content) && content.some((b) => b?.type === "tool_use" && EDIT_TOOLS.has(b.name))
}

function main() {
  const data = JSON.parse(readFileSync(0, "utf8"))
  if (data.stop_hook_active || !data.transcript_path) return
  const entries = readFileSync(data.transcript_path, "utf8")
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
  const start = Math.max(entries.findLastIndex(isRealPrompt), 0)
  if (entries.slice(start).some(editedFiles)) {
    process.stdout.write(JSON.stringify({ decision: "block", reason: REASON }))
  }
}

try {
  main()
} catch {
  // A failing hook must never block Claude from stopping.
}
