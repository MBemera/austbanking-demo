import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import type { Express } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";
import OpenAI from "openai";
import { Agent, OpenAIResponsesModel, Runner, assistant, user, tool } from "@openai/agents";

import { caseTools, toolRules, type CaseTools, type ToolName } from "./caseTools.js";

const issuer = "https://auth.openai.com";
const keys = createRemoteJWKSet(new URL(issuer + "/.well-known/jwks.json"));
const resource = "https://api.openai.com/v1";
const origin = "http://127.0.0.1:5173";
const redirect_uri = origin + "/api/plan/callback";
const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const random = () => randomBytes(32).toString("base64url");

const schema = z.object({ host: z.string(), client: z.string().optional(), subject: z.string().optional() });
function registrationData(registration: string) {
  mkdirSync("secrets", { recursive: true, mode: 0o700 });
  if (!existsSync(registration))
    writeFileSync(registration, JSON.stringify({ host: "urn:uuid:" + randomUUID() }), { mode: 0o600, flag: "wx" });
  return schema.parse(JSON.parse(readFileSync(registration, "utf8")));
}

type Plan = { token: string; expires: number; model: string };
const sessions = new Map<string, Plan>();
const attempts = new Map<
  string,
  { nonce: string; verifier: string; state: string; expires: number; client?: string }
>();
function cookie(header = "", name = "ausplan") {
  return (
    header
      .split("; ")
      .find((part) => part.startsWith(name + "="))
      ?.slice(name.length + 1) ?? ""
  );
}
export function getPlan(header?: string) {
  const plan = sessions.get(cookie(header));
  if (plan && plan.expires > Date.now()) return plan;
}
const options = { httpOnly: true, sameSite: "lax" as const, path: "/" };
export function mountPlan(
  app: Express,
  registration = "secrets/plan.json",
  verifyKeys: Parameters<typeof jwtVerify>[1] = keys
) {
  app.get("/api/plan", (req, res) => {
    const plan = getPlan(req.headers.cookie);
    res.json({ connected: !!plan, model: plan?.model });
  });
  app.post("/api/plan/:action", (req, res) => {
    if (req.headers.origin !== origin || req.headers["x-ausbank"] !== "plan") return void res.sendStatus(403);
    if (req.params.action === "disconnect") {
      sessions.delete(cookie(req.headers.cookie));
      attempts.delete(cookie(req.headers.cookie, "auspending"));
      res.clearCookie("ausplan", options).clearCookie("auspending", options).json({ connected: false });
      return;
    }
    if (req.params.action !== "start") return void res.sendStatus(404);
    const { host, client } = registrationData(registration);
    const id = random(),
      nonce = random(),
      verifier = random(),
      state = random();
    attempts.set(id, { nonce, verifier, state, client, expires: Date.now() + 600000 });
    setTimeout(() => attempts.delete(id), 600000).unref();
    const params = new URLSearchParams({
      client_id: client ?? "dynamic_agent_client",
      ...(!client ? { agent_name_hint: "AusBank Support Copilot" } : {}),
      ext_agent_host_id: host,
      response_type: "code",
      redirect_uri,
      scope,
      resource,
      state,
      nonce,
      code_challenge_method: "S256",
      code_challenge: createHash("sha256").update(verifier).digest("base64url")
    });
    res
      .cookie("auspending", id, { ...options, maxAge: 600000 })
      .json({ url: issuer + "/api/accounts/authorize?" + params });
  });
  app.get("/api/plan/callback", async (req, res) => {
    res.setHeader("Referrer-Policy", "no-referrer");
    const id = cookie(req.headers.cookie, "auspending"),
      pending = attempts.get(id);
    if (!pending || pending.expires <= Date.now() || req.query.state !== pending.state)
      return void res.sendStatus(400);
    attempts.delete(id);
    res.clearCookie("auspending", options);
    try {
      const client_id = req.query.client_id ?? pending.client,
        code = req.query.code;
      if (
        req.query.error ||
        typeof code !== "string" ||
        typeof client_id !== "string" ||
        !client_id ||
        client_id === "dynamic_agent_client" ||
        (pending.client && pending.client !== client_id)
      )
        throw Error();
      const result = await fetch(issuer + "/api/accounts/oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id,
          code,
          resource,
          redirect_uri,
          grant_type: "authorization_code",
          code_verifier: pending.verifier
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (!result.ok) throw Error();
      const data = z
        .object({
          id_token: z.string(),
          access_token: z.string().min(1),
          scope: z.string(),
          expires_in: z.number().positive()
        })
        .parse(await result.json());
      const { payload } = await jwtVerify(data.id_token, verifyKeys, {
        issuer,
        audience: client_id,
        requiredClaims: ["exp", "sub", "nonce"]
      });
      const saved = registrationData(registration);
      if (
        payload.nonce !== pending.nonce ||
        !payload.sub ||
        (saved.client && (saved.client !== client_id || saved.subject !== payload.sub)) ||
        !["resource.invoke", "chatgpt.tokens.use.direct"].every((s) => data.scope.split(" ").includes(s))
      )
        throw Error();
      const catalog = await fetch(resource + "/models", {
        headers: { Authorization: "Bearer " + data.access_token },
        signal: AbortSignal.timeout(15000)
      });
      if (!catalog.ok) throw Error();
      const model = z
        .object({ models: z.array(z.object({ visibility: z.string(), slug: z.string() })) })
        .parse(await catalog.json())
        .models.find((m) => m.visibility === "list")?.slug;
      if (!model) throw Error();
      writeFileSync(registration, JSON.stringify({ ...saved, client: client_id, subject: payload.sub }), {
        mode: 0o600
      });
      const session = random(),
        ttl = Math.min(data.expires_in, 3600) * 1000;
      sessions.delete(cookie(req.headers.cookie));
      sessions.set(session, { token: data.access_token, model, expires: Date.now() + ttl });
      setTimeout(() => sessions.delete(session), ttl).unref();
      res.cookie("ausplan", session, { ...options, maxAge: ttl }).redirect(origin + "/?plan=ready");
    } catch {
      res.redirect(origin + "/?plan=failed");
    }
  });
}

export async function* planAnswer(
  plan: Plan,
  messages: { role: string; content: string }[],
  workspace?: CaseTools
) {
  const client = new OpenAI({
    apiKey: plan.token,
    baseURL: resource,
    maxRetries: 0,
    timeout: 60000,
    // Keep the HTTP contract limited to fields supported for plan inference.
    fetch: async (url, init) => {
      const body = JSON.parse(String(init?.body));
      if (String(url) !== resource + "/responses" || !body.stream || !Array.isArray(body.input)) throw Error();
      const { model, instructions, input, tools } = body;
      return fetch(url, {
        ...init,
        body: JSON.stringify({
          model,
          instructions,
          input,
          tools: workspace ? tools : undefined,
          store: false,
          stream: true
        })
      });
    }
  });
  const agent = new Agent({
    name: "AusBank",
    instructions: messages[0].content + (workspace ? "\n" + toolRules : ""),
    tools: workspace
      ? (Object.keys(caseTools) as ToolName[]).map((name) =>
          tool({
            name,
            description: caseTools[name],
            parameters: z.object({}).strict(),
            execute: async () => workspace.call(name)
          })
        )
      : [],
    model: new OpenAIResponsesModel(client, plan.model),
    modelSettings: { store: false }
  });
  const run = await new Runner({ tracingDisabled: true }).run(
    agent,
    messages.slice(1).map((m) => (m.role === "assistant" ? assistant(m.content) : user(m.content))),
    { stream: true, maxTurns: workspace ? 5 : 1 }
  );
  if (!workspace) for await (const chunk of run.toTextStream()) yield chunk;
  else
    for await (const _event of run) {
      /* Drain tool turns without exposing intermediate text. */
    }
  await run.completed;
  if (workspace && typeof run.finalOutput === "string") yield run.finalOutput;
}
