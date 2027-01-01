import type { HadryCodeEvent } from "@hadrycode/client"
import type { SelectedEvent, SubscribeOptions } from "@hadrycode/client/promise/api"

type EventType = Exclude<HadryCodeEvent["type"], "server.connected">

export interface EventDomain {
  readonly subscribe: <Type extends EventType = EventType>(
    options?: SubscribeOptions<Type>,
  ) => AsyncIterable<SelectedEvent<HadryCodeEvent, Type>>
}
