# Reporting a security problem

The `server/` takes real payments, so please don't open a public issue for a security problem.
Report it privately through GitHub instead: **Security** tab > **Report a vulnerability**.

Never paste keys (`TAMAMO_SECRET_KEY`, `TAMAMO_WEBHOOK_SECRET`, `TELEGRAM_BOT_TOKEN`,
`DATABASE_URL`) into an issue or pull request. If one leaks, rotate it in the Tamamo dashboard,
@BotFather or your database host straight away.

Problems in Tamamo Payments itself (the API, the SDK or tamamogram.com) belong to Tamamo, not to
this repository.
