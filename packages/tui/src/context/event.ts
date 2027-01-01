import type { HadryCodeEvent } from "@hadrycode/client"
import { useClient } from "./client"

type EventMetadata = {
  directory: string | undefined
}
type HadryCodeEventMap = { [Type in HadryCodeEvent["type"]]: Extract<HadryCodeEvent, { type: Type }> }

export function useEvent() {
  const client = useClient()

  function subscribe(handler: (event: HadryCodeEvent, metadata: EventMetadata) => void) {
    return client.event.listen(({ details }) => {
      if (details.type === "server.connected") return
      handler(details, { directory: details.location?.directory })
    })
  }

  function on<T extends HadryCodeEvent["type"]>(
    type: T,
    handler: (event: HadryCodeEventMap[T], metadata: EventMetadata) => void,
  ) {
    return client.event.on(type, (event) => {
      handler(event, { directory: event.location?.directory })
    })
  }

  return {
    subscribe,
    on,
  }
}
