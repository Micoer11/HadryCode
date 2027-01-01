export * as HadryCodeWorkerd from "./workerd"

import { Layer } from "effect"
import type { Config, Scope } from "effect"
import { WorkerdProfile } from "../internal/workerd"
import { HadryCode } from "./hadrycode"

export type Configuration = WorkerdProfile.Configuration

export interface CreateOptions<R = never> extends WorkerdProfile.Options {
  readonly log?: HadryCode.CreateOptions["log"]
  readonly plugins?: HadryCode.CreateOptions["plugins"]
  readonly workspaceProviders?: HadryCode.CreateOptions["workspaceProviders"]
  readonly instances?: HadryCode.CreateOptions<R>["instances"]
}

export const create = <R = never>({ log, plugins, workspaceProviders, instances, ...options }: CreateOptions<R>) => {
  const profile = WorkerdProfile.make(options)
  return HadryCode.create(
    { ...profile.options, log, plugins, workspaceProviders, instances },
    { overrides: profile.replacements },
  )
}

export const layer = <R = never>(
  options: CreateOptions<R>,
): Layer.Layer<HadryCode.Service, Config.ConfigError | Error, Exclude<R, Scope.Scope>> =>
  Layer.effect(HadryCode.Service, create(options))

export type Interface = HadryCode.Interface
export type Requirements = Scope.Scope
