import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { MIGRATION_SOURCE_DEFINITIONS } from "../src/migration-manifests.js"

test("audited component builders distinguish reviewed Unicode presentation from unfinished custom emoji", () => {
  const source = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "cappyeo@0.34.1")!
  for (const tool of ["components_v2_build_section", "components_v2_build_media_gallery"]) {
    const mapping = source.groups.find(row => row.sourceNames?.includes(tool))!
    assert.ok(mapping)
    assert.equal(mapping.disposition, "review-required")
    assert.match(mapping.instruction, /emoji:\{kind:unicode,name\}/u)
    assert.match(mapping.instruction, /emoji-only links/u)
    assert.match(mapping.instruction, /Managed request buttons retain required labels/u)
    assert.match(mapping.instruction, /custom emoji.*unfinished/u)
    assert.match(mapping.instruction, /empty alt.*API-evidence-needed/u)
    assert.ok(mapping.targetTools.includes("plan_component_message"))
  }
})


test("Cappyeo ButtonBase source variants and Orygn guild-media have distinct migration evidence", async () => {
  const orygn = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "orygn@2.0.0")!
  const cappyeo = MIGRATION_SOURCE_DEFINITIONS.find(row => row.id === "cappyeo@0.34.1")!
  const cappyeoMapping = cappyeo.groups.find(row => row.sourceNames?.includes("components_v2_build_section"))!
  const orygnMapping = orygn.groups.find(row => row.id === "messages-and-reactions")!
  for (const mapping of [cappyeoMapping, orygnMapping]) {
    assert.equal(mapping.disposition, "review-required")
    assert.match(mapping.instruction, /Cappyeo's ButtonBase[^.]*id-only[^.]*animated[^.]*unfinished/u)
    assert.match(mapping.instruction, /Orygn's guild-message media[^.]*layoutFormat:media/u)
  }
  const docs = await readFile(new URL("../docs/migration.md", import.meta.url), "utf8")
  assert.match(docs, /Cappyeo's `ButtonBase`[^.]*id-only[^.]*animated[^.]*unfinished/u)
  assert.match(docs, /^Orygn's guild-message media[^.]*layoutFormat: "media"/mu)
})
