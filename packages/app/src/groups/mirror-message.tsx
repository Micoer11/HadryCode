import type { SessionMessageSynthetic } from "@hadrycode/client/promise"
import { Show } from "solid-js"
import { Markdown } from "@hadrycode/session-ui/markdown"
import { BotLogo } from "@/bots/logo"
import { botById } from "@/bots/store"
import { useLanguage } from "@/runtime/i18n/language"
import { mirroredGroupReply } from "./model"
import "./groups.css"

/** A teammate bot's reply mirrored into this bot's session, rendered like a normal group bot message. */
export function GroupMirrorMessage(props: { message: SessionMessageSynthetic; serverKey: string }) {
  const language = useLanguage()
  const reply = () => mirroredGroupReply(props.message)
  const bot = () => {
    const id = reply()?.authorBotId
    return id ? botById(props.serverKey, id) : undefined
  }

  return (
    <Show when={reply()}>
      {(value) => (
        <div
          class="groups-message groups-message-bot group-mirror-message"
          data-component="group-mirror-message"
          data-mirror-id={props.message.id}
        >
          <BotLogo logo={bot()?.logo} size="small" />
          <div class="groups-message-body">
            <div class="groups-message-head">
              <span class="groups-message-author" dir="auto">
                {value().authorName}
              </span>
              <Show when={value().taskFrom}>
                {(from) => (
                  <span class="groups-message-task" dir="auto">
                    {language.t("groups.chat.taskFrom", { bot: from() })}
                  </span>
                )}
              </Show>
            </div>
            <Show when={value().body}>
              <div class="groups-message-content">
                <Markdown text={value().body} cacheKey={`${props.message.id}:mirror`} />
              </div>
            </Show>
          </div>
        </div>
      )}
    </Show>
  )
}
