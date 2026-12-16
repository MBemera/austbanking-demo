"""One RadSim process per thread. Never expose the general coding tool registry."""
import json
import sys
import re
from contextlib import redirect_stdout

wire = sys.stdout
with redirect_stdout(sys.stderr):
    from radsim import __version__
    from radsim.agent import RadSimAgent
    from radsim.config import Config

if __version__ != "1.8.0":
    raise RuntimeError("Install harness/requirements.txt")


def write(value):
    print(json.dumps(value), file=wire, flush=True)


class BankAgent(RadSimAgent):
    """Use RadSim's response loop with the host's fixed banking tools and provider."""

    def _execute_tool_guarded(self, name, args):
        if name != self.allowed or args:
            raise ValueError("Capability not granted")
        write({"tool": name, "skill": self.skill})
        self.result = json.loads(input())["answer"]
        if not isinstance(self.result, str):
            raise ValueError("Missing tool result")
        return {"success": True, "output": self.result}

    def choose_skill(self, req):
        text = req["q"].lower().strip()
        first = text.split()[0]
        if first in req["skills"]:
            return first
        if re.search(r"\b(handoff|draft|case note)\b", text):
            return "/handoff"
        if re.search(r"\b(risk|urgent)\b", text):
            return "/risk"
        if re.search(r"\b(knowledge|tools|skills|playbook|how do i)\b|kb-", text):
            return "/ask"
        if self.messages and re.match(r"^(yes|please do|go ahead)\b", text):
            return "/ask"
        return "/auto" if req["hasCase"] else "/ask"

    def _call_api(self):
        return {"content": [{"type": "text", "text": self.result}]}

    def turn(self, req):
        self.messages = req["history"][-12:]
        self.messages.append({"role": "user", "content": req["q"]})
        self.allowed = req["capability"]
        self.skill = self.choose_skill(req)
        # Only the authenticated host may grant a tool. Model text is never a command.
        if self.allowed not in {"bank", "documents", "handoff", "inbox", "write", "shared", "records"}:
            raise ValueError("Unknown capability")
        return self._handle_response({"content": [{
            "type": "tool_use", "name": self.allowed, "input": {}, "id": req["uid"]
        }]})


def serve():
    agent = BankAgent(Config("openai", "", "ausbank", safe_mode=True,
                             no_skills=True, no_context_files=True, stream=False))
    agent.session_id = sys.argv[1]
    for line in sys.stdin:
        write({"answer": agent.turn(json.loads(line))})


with redirect_stdout(sys.stderr):
    serve()
