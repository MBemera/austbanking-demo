import { spawn, execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { z } from "zod";

const python = resolve(".run/rad/bin/python");
const env = { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" };
const readMail = promisify(execFile);

export const mailReady = () =>
  Boolean(
    process.env.AUSBANK_MAIL_HOST &&
    process.env.AUSBANK_MAIL_USER &&
    process.env.AUSBANK_MAIL_PASSWORD,
  );

export async function inbox() {
  if (!mailReady()) throw Error("Mailbox unavailable");
  const { stdout } = await readMail(
    python,
    ["-I", resolve("harness/inbox.py")],
    {
      timeout: 20000,
      maxBuffer: 32768,
      env: {
        ...env,
        MAIL_HOST: process.env.AUSBANK_MAIL_HOST,
        MAIL_USER: process.env.AUSBANK_MAIL_USER,
        MAIL_PASSWORD: process.env.AUSBANK_MAIL_PASSWORD,
      },
    },
  );
  return (
    z.array(z.string()).max(5).parse(JSON.parse(stdout)).join("\n") ||
    "No messages."
  );
}

export type WorkerPlan = {
  skill: string;
  plan?: string;
  suggestedTools: string[];
};

// Serialized by the durable per-thread queue. No shell or inherited provider credentials.
export async function startWorker(id: string) {
  const cwd = resolve("secrets/threads", z.uuid().parse(id));
  await fs.mkdir(cwd, { recursive: true, mode: 0o700 });
  const child = spawn(python, ["-I", "-u", resolve("harness/worker.py"), id], {
    cwd,
    env: { ...env, HOME: cwd },
    stdio: ["pipe", "pipe", "ignore"],
  });
  child.on("error", () => child.stdout.destroy());
  child.stdin.on("error", () => child.kill());
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();

  async function exchange(message: unknown, timeoutMs = 120000) {
    child.stdin.write(JSON.stringify(message) + "\n");
    const limit = setTimeout(() => child.kill(), timeoutMs);
    try {
      const line = await lines.next();
      if (line.done) throw Error("Worker unavailable");
      return JSON.parse(line.value);
    } finally {
      clearTimeout(limit);
    }
  }

  return {
    close: () => child.kill(),
    async turn(
      input: {
        capability: string;
        skills: string[];
        uid: string;
        q: string;
        history: unknown;
        hasCase: boolean;
        caseId?: string;
      },
      perform: (plan: WorkerPlan) => Promise<string>,
    ) {
      const call = await exchange(input, 30000);
      if (call.tool !== input.capability || !input.skills.includes(call.skill))
        throw Error("Denied");
      const result = await perform({
        skill: call.skill,
        plan: typeof call.plan === "string" ? call.plan : undefined,
        suggestedTools: Array.isArray(call.suggested_tools)
          ? call.suggested_tools.filter((x: unknown): x is string => typeof x === "string")
          : [],
      });
      const final = await exchange({ answer: result }, 30000);
      if (final.answer !== result) throw Error("Invalid result");
      return result;
    },
  };
}
