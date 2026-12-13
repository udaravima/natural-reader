"""Ask for missing information in text chat without holding a worker open."""
from ...llm.types import ToolSpec


class AskUser:
    name = "ask_user"
    source = "app"
    reads_documents = False
    spec = ToolSpec(name=name, description=(
        "Only when a decision or missing detail is essential, ask one concise question in the user's language. "
        "Do not ask for secrets or credentials. Include independent tool calls in this same batch. "
        "The app displays the question and ends this turn after those calls. Wait for the next user message "
        "before doing dependent work. Do not repeat the question in your reply."),
        parameters={"type": "object", "properties": {"question": {"type": "string", "maxLength": 500}},
                    "required": ["question"]})

    def available(self, ctx):
        return getattr(ctx, "interactive", False)

    async def execute(self, args, ctx):
        question = args.get("question")
        if not isinstance(question, str) or not question.strip() or len(question) > 500:
            return {"error": "Ask one question of up to 500 characters."}
        return {"question": question.strip(), "message": "Awaiting the user's next message."}

    def summarize(self, args, result, ctx):
        return {"ok": True, "summary_text": result["question"]}


TOOL = AskUser()
