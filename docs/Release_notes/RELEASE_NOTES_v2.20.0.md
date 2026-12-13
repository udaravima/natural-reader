# v2.20.0 — Chat that keeps working

Text replies keep running after you leave the page. You can return to see progress, correct the assistant mid-answer or retry a failed turn with its original files.

## What to try

- Start a long text answer, close the tab and reopen the conversation. The server saves progress. **Stop** keeps the partial answer. **Continue** adds a follow-up. **Try again** replaces the latest interrupted or failed answer and can remove its attached media.
- Expand a tool line between paragraphs to see its arguments and outcome. Models that provide thinking can show it separately for each round.
- Click a direct HTTPS media preview to load it. For new media, review the prompt and provider before choosing **Generate**. Return later to play or download the result.
- In Talk, try a question in Sinhala or Tamil without requesting a language switch. Check the transcript if the answer uses the wrong language. On a verified phone line, listen for the introduction, verification, greeting and help question in that order.

## Queue, steer and clarify

- While the assistant answers, **Queue** holds one text message in this tab. **Steer now** stops the active reply and sends the correction after the partial answer is saved. Reloading the tab clears an unsent message.
- The assistant can ask for clarification and finish independent calls from the same batch. Reply in the conversation to continue.
- A slow web lookup can overlap one additional model step. Search approval still covers only the displayed query. The additional step counts toward token usage.

## Upgrading from v2.19.0

1. Back up PostgreSQL, document storage and configuration together. Verify a restore on a separate system. Allow running renders to finish before maintenance.
2. Deploy matching frontend and backend builds. Backend startup applies [migration 040](../../server/sql/040_chat_media.sql). Check that the migration completed and that you can reopen an existing conversation.
3. Generation, media search and saved picture tools default to off. To enable them, follow [provider setup](../DEPLOYMENT.md#background-media-in-chat) and check the enabled profiles. Review storage, external processing and daily limits first.
4. Save an introduction-only welcome for verified phone lines. Test one with a designated account. Existing voice and recognition choices are unchanged.
5. Test the [two-project example](../demo/README.md) and [chat checks](../TESTING.md#chat-release-checks). If rollback is necessary, follow the [restore procedure](../MAINTENANCE.md#rolling-back). Migration 040 has no scripted downgrade.

The app stores generated files in PostgreSQL. A file can be up to 64 MiB. Cancelling a render can discard its result while the provider continues to bill. Check the provider before retrying an interrupted job.

## Downloads

The Chrome extension remains at 0.3.1. The optional Keycloak theme is unchanged. Verify the ZIP files against SHA256SUMS before installing.
