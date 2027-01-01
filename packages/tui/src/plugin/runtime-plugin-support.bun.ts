import { ensurePluginRuntime, provides } from "@hadrycode/plugin/runtime"
import { Plugin, PluginContextProvider, usePlugin } from "@hadrycode/plugin/tui"
import { ensureRuntimePluginSupport } from "@opentui/solid/runtime-plugin-support/configure"

ensurePluginRuntime()
ensureRuntimePluginSupport({
  additional: {
    "@hadrycode/plugin/tui": { Plugin, PluginContextProvider, usePlugin },
  },
  preserve: provides,
})
