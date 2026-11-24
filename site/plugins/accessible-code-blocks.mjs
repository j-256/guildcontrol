export default function accessibleCodeBlocks() {
  return {
    name: "Accessible titled code examples",
    hooks: {
      postprocessRenderedBlock({ codeBlock, renderData }) {
        const explicitTitle = codeBlock.props.title
        const groupIndex = codeBlock.parentDocument?.positionInDocument?.groupIndex
        const title = typeof explicitTitle === "string" && explicitTitle.trim().length > 0
          ? explicitTitle : Number.isSafeInteger(groupIndex) && groupIndex >= 0 ? `Code example ${groupIndex + 1}` : null
        if (title === null) return
        function label(node) {
          if (node.type === "element" && node.tagName === "pre") node.properties.title = title
          for (const child of node.children ?? []) label(child)
        }
        label(renderData.blockAst)
      },
    },
  }
}
