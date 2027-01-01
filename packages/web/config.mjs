const stage = process.env.SST_STAGE || "dev"

export default {
  url: stage === "production" ? "https://hadrycode.ai" : `https://${stage}.hadrycode.ai`,
  console: stage === "production" ? "https://hadrycode.ai/auth" : `https://${stage}.hadrycode.ai/auth`,
  email: "help@anoma.ly",
  socialCard: "https://social-cards.sst.dev",
  github: "https://github.com/Micoer11/HadryCode",
  discord: "https://hadrycode.ai/discord",
  headerLinks: [
    { name: "app.header.home", url: "/" },
    { name: "app.header.docs", url: "/v2/docs" },
  ],
}
