# v2.17.1 — Library shortcuts and shared model settings

Choose **From Library** on Reader home, then a project and a file.
Personal uploads and shared files have their own folder.
Search appears when a list has more than eight filenames, chat titles or PDF
chapter titles. Navigation and account controls stay in place across views.
Browser tabs, home screen icons and the Keycloak login page now share the book icon.

## Before upgrading

**Personal model overrides no longer apply.** If you rely on a particular
context size, set it under **Admin → Models → Per-model sizes** and check
`INFERENCE_NUM_CTX_MAX` (default 32,768 tokens). Without a configured size,
chat uses 16,384 tokens within the cap. The helper can reuse a matching
loaded Ollama context within the cap. Larger windows use more memory.

**Admin → Defaults → Thinking** controls typed chats. Talk requests thinking
off. The provider controls chat keep-alive and reply length. Users can still
choose an available model, voice and assistant profile.

Deploy the frontend and backend together. No database migrations are required.
The optional theme ZIP contains the updated Keycloak icon.
See the [deployment guide](https://github.com/udaravima/natural-reader/blob/v2.17.1/docs/DEPLOYMENT.md#context-sizes-windows-and-the-models-section).
