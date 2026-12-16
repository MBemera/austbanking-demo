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
        write({
            "tool": name,
            "skill": self.skill,
            "plan": self.plan,
            "suggested_tools": self.suggested_tools,
        })
        self.result = json.loads(input())["answer"]
        if not isinstance(self.result, str):
            raise ValueError("Missing tool result")
        return {"success": True, "output": self.result}

    def choose_skill(self, req):
        text = req["q"].lower().strip()
        first = text.split()[0] if text else ""
        if first in req["skills"]:
            return first
        if re.search(r"\b(tasks?|todo|to-do|address today|workload|queue|open items|what.*do i have)\b", text):
            return "/ask"
        if re.search(r"\b(handoff|draft|case note|hand over)\b", text):
            return "/handoff"
        if re.search(r"\b(risk|urgent|fraud|scam|compliance|apra|cps)\b", text):
            return "/risk"
        if re.search(r"\b(redact|mask|pii|sensitive)\b", text):
            return "/redact"
        if re.search(r"\b(diagnos|payment|osko|bpay|becs|npp|payid|transfer|duplicate|double charge|fare)\b", text):
            return "/diagnose"
        if re.search(r"\b(investigat|reconcil|discrepanc|evidence|document|audit)\b", text):
            return "/investigate"
        if re.search(r"\b(knowledge|tools|skills|playbook|how do i|tasks?|queue|cases?|threads?|bank|transactions?)\b|kb-", text):
            return "/ask"
        if self.messages and re.match(r"^(yes|please do|go ahead)\b", text):
            return "/ask"
        return "/auto" if req["hasCase"] else "/ask"

    def build_plan(self, req, skill):
        text = req["q"].lower().strip()
        suggested = []
        if re.search(r"\b(task|todo|to-do|address today|priority|priorities|queue|workload|open items|what.*do i have)\b", text):
            suggested.extend(["list_tasks", "list_cases"])
        if re.search(r"\b(case|cases|queue|urgent|critical|all cases|overview)\b", text):
            if "list_cases" not in suggested:
                suggested.append("list_cases")
        if re.search(r"\b(transaction|ledger|payment|charge|fare|debit|credit|pending|posted|osko|bpay|becs|card)\b", text):
            suggested.append("search_transactions")
        if req.get("hasCase"):
            if "inspect_case" not in suggested:
                suggested.append("inspect_case")
            if skill in {"/auto", "/diagnose", "/investigate", "/handoff"} or re.search(r"\b(check|compar|reconcil|verif|evidenc|analy)\b", text):
                suggested.append("reconcile_evidence")
            if skill in {"/auto", "/risk", "/handoff"} or re.search(r"\b(risk|urgent|escalat|policy|protocol|owner)\b", text):
                suggested.append("assess_risk")
        if re.search(r"\b(thread|threads|handoff|other thread|share|colleague|team)\b", text):
            suggested.append("list_workspace_threads")
        if re.search(r"\b(file|files|report|brief|document|notes?)\b", text):
            suggested.append("read_thread_files")
        if re.search(r"\b(bank|ausbank|rail|npp|osko|bpay|cdr|apra|cps|oaic|austrac|policy|rule|kb-|guide|knowledge)\b", text) or not suggested:
            suggested.append("search_knowledge")

        # Deduplicate preserving order
        seen = set()
        deduped = []
        for item in suggested:
            if item not in seen:
                seen.add(item)
                deduped.append(item)

        case_label = req.get("caseId") or "workspace-wide context"
        return (
            f"RadSim worker routing {skill} on {case_label} "
            f"(suggested tools: {', '.join(deduped)})"
        ), deduped

    def _call_api(self):
        return {"content": [{"type": "text", "text": self.result}]}

    def turn(self, req):
        self.messages = req["history"][-12:]
        self.messages.append({"role": "user", "content": req["q"]})
        self.allowed = req["capability"]
        self.skill = self.choose_skill(req)
        self.plan, self.suggested_tools = self.build_plan(req, self.skill)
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
