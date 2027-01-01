import { Plugin } from "@hadrycode/plugin/tui"
import { createMermaidCodeBlockRenderer } from "./markdown.js"
import { resolveHadryCodeDiagramPalette } from "./palette.js"

export default Plugin.define({
  id: "hadrycode.merman",
  setup(context) {
    context.markdown.registerCodeBlockRenderer(
      "mermaid",
      createMermaidCodeBlockRenderer(context.renderer, () => ({
        colors: resolveHadryCodeDiagramPalette(context.theme, context.themeMode),
      })),
    )
  },
})
