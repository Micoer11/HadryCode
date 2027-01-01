import { expect, test } from "bun:test"
import { Env } from "../src/env"

test("session environment omits server credentials", () => {
  const previousPassword = process.env.HADRYCODE_PASSWORD
  const previousServerPassword = process.env.HADRYCODE_SERVER_PASSWORD
  const previousValue = process.env.HADRYCODE_SESSION_ENV_TEST
  process.env.HADRYCODE_PASSWORD = "password"
  process.env.HADRYCODE_SERVER_PASSWORD = "legacy"
  process.env.HADRYCODE_SESSION_ENV_TEST = "included"

  const environment = Env.session()

  if (previousPassword === undefined) delete process.env.HADRYCODE_PASSWORD
  else process.env.HADRYCODE_PASSWORD = previousPassword
  if (previousServerPassword === undefined) delete process.env.HADRYCODE_SERVER_PASSWORD
  else process.env.HADRYCODE_SERVER_PASSWORD = previousServerPassword
  if (previousValue === undefined) delete process.env.HADRYCODE_SESSION_ENV_TEST
  else process.env.HADRYCODE_SESSION_ENV_TEST = previousValue

  expect(environment.HADRYCODE_PASSWORD).toBeUndefined()
  expect(environment.HADRYCODE_SERVER_PASSWORD).toBeUndefined()
  expect(environment.HADRYCODE_SESSION_ENV_TEST).toBe("included")
})
