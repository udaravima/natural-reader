"""Offer a render inline. Only an authenticated confirmation can queue work."""
from ...llm.types import ToolSpec
from ...services import chat_media


class GenerateMedia:
    name = "generate_media"
    source = "app"
    reads_documents = False
    spec = ToolSpec(name=name, description=(
        "Offer to create an image, narrated audio or video when requested. The person reviews the exact prompt "
        "and starts generation separately. For audio give the exact narration. Do not include secrets. "
        "Continue answering without waiting, inventing a URL or claiming the file is ready."),
        parameters={"type": "object", "properties": {
            "kind": {"type": "string", "enum": ["image", "audio", "video"]},
            "prompt": {"type": "string", "maxLength": 2000}}, "required": ["kind", "prompt"]})

    def available(self, ctx):
        return bool(getattr(ctx, "media", None))

    async def execute(self, args, ctx):
        kind, prompt = args.get("kind"), args.get("prompt")
        if not isinstance(kind, str) or kind not in ctx.media:
            return {"error": "Enabled media types: " + ", ".join(ctx.media)}
        if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 2000:
            return {"error": "Supply a prompt of 1 to 2000 characters."}
        jid = await chat_media.propose(ctx.reply_id, ctx.profile_id, kind, ctx.media[kind], prompt.strip())
        return {"message": f"The {kind} proposal is displayed for approval. Continue your answer.", "_job": jid}

    def summarize(self, args, result, ctx):
        return {"ok": True, "summary_text": result["message"], "media": {"id": result["_job"]}}


TOOL = GenerateMedia()
