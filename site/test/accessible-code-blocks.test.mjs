import assert from "node:assert/strict"
import test from "node:test"
import { ExpressiveCode } from "expressive-code"
import accessibleCodeBlocks from "../plugins/accessible-code-blocks.mjs"

test("rendered titled code examples have distinct accessible scroll-region labels", async () => {
  const engine = new ExpressiveCode({ plugins: [accessibleCodeBlocks()], shiki: false })
  const labels = []
  function collect(node) {
    if (node.type === "element" && node.tagName === "pre") labels.push(node.properties.title)
    for (const child of node.children ?? []) collect(child)
  }
  for (const title of ["Exact recipient configuration", "Reviewed private message"]) {
    const { renderedGroupAst } = await engine.render({ code: '{ "recipientId": "EXACT_RECIPIENT" }', language: "json", meta: `title="${title}"` })
    collect(renderedGroupAst)
  }
  assert.deepEqual(labels, ["Exact recipient configuration", "Reviewed private message"])
  for (const groupIndex of [0, 1]) {
    const { renderedGroupAst } = await engine.render({ code: "reviewed_command --exact", language: "sh", parentDocument: { positionInDocument: { groupIndex } } })
    collect(renderedGroupAst)
  }
  assert.deepEqual(labels.slice(2), ["Code example 1", "Code example 2"])
})
