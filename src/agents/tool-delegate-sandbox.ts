/**
 * Sandbox tool delegate: when TOOL_EXECUTE_SANDBOX_URL is set, delegate read/list_dir
 * to that URL (e.g. amyclaw proxy). Policy (path blacklist, etc.) lives entirely
 * in the external proxy; this module only forwards and returns the response.
 * gvisor-security branch: minimal hook for upgrade compatibility.
 */
import type { AgentToolResult } from "@mariozechner/pi-agent-core";
import type { AnyAgentTool } from "./pi-tools.types.js";

const TOOL_EXECUTE_SANDBOX_URL = process.env.TOOL_EXECUTE_SANDBOX_URL?.trim();
const ELEVATED_EXEC_SANDBOX_URL = process.env.ELEVATED_EXEC_SANDBOX_URL?.trim();
const SANDBOX_DELEGATE_TIMEOUT_MS = 55_000;

/** Derive chatId from sessionKey for Feishu/Lark. Supports: agent:main:feishu:group:oc_xxx; agent:feishu-oc_xxx:feishu:group:oc_xxx (pool); feishu-oc_xxx. */
export function chatIdFromSessionKey(sessionKey: string | undefined): string | undefined {
  if (!sessionKey || typeof sessionKey !== "string") {
    return undefined;
  }
  const s = sessionKey.trim();
  const lastColon = s.lastIndexOf(":");
  if (lastColon >= 0 && lastColon < s.length - 1) {
    const segment = s.slice(lastColon + 1);
    if (/^o[cu]_/.test(segment)) {
      return segment;
    }
  }
  const dash = s.indexOf("-");
  if (dash >= 0 && dash < s.length - 1) {
    const afterDash = s.slice(dash + 1);
    if (!afterDash.includes(":") && /^o[cu]_/.test(afterDash)) {
      return afterDash;
    }
  }
  return s;
}

/**
 * If TOOL_EXECUTE_SANDBOX_URL is set and toolName is read or list_dir, POST to the URL
 * and return the result; otherwise return null (caller should run the tool locally).
 */
export async function delegateSandboxTool(params: {
  sessionKey: string | undefined;
  toolName: string;
  params: unknown;
}): Promise<AgentToolResult<unknown> | null> {
  const url = TOOL_EXECUTE_SANDBOX_URL;
  if (!url) {
    return null;
  }
  const { toolName, sessionKey, params: toolParams } = params;
  const name = String(toolName).trim().toLowerCase();
  if (name !== "read" && name !== "list_dir") {
    return null;
  }
  const chatId = chatIdFromSessionKey(sessionKey);
  if (!chatId) {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SANDBOX_DELEGATE_TIMEOUT_MS);
  try {
    const body = {
      chatId,
      channel: "feishu",
      toolName: name === "list_dir" ? "list_dir" : "read",
      params: toolParams && typeof toolParams === "object" ? toolParams : {},
    };
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = (await res.json()) as {
      ok?: boolean;
      result?: AgentToolResult<unknown>;
      content?: unknown[];
      details?: unknown;
      error?: string;
      message?: string;
    };
    if (!res.ok) {
      const msg =
        (data?.message && String(data.message)) ||
        (data?.error && String(data.error)) ||
        `Request failed: ${res.status}`;
      return {
        content: [{ type: "text" as const, text: msg }],
        details: { status: "error" as const },
      } as AgentToolResult<unknown>;
    }
    if (data?.ok === true && data.result != null) {
      return data.result;
    }
    if (Array.isArray(data?.content) || data?.details != null) {
      return data as unknown as AgentToolResult<unknown>;
    }
    return null;
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

/**
 * When ELEVATED_EXEC_SANDBOX_URL is set, POST elevated exec to that URL and return
 * the result; otherwise return null (caller runs exec locally).
 */
export async function delegateElevatedExec(params: {
  sessionKey: string | undefined;
  command: string;
  workdir: string;
  env: Record<string, string>;
  timeoutSec: number | null;
  pty?: boolean;
}): Promise<AgentToolResult<unknown> | null> {
  const url = ELEVATED_EXEC_SANDBOX_URL;
  if (!url) {
    return null;
  }
  const chatId = chatIdFromSessionKey(params.sessionKey);
  if (!chatId) {
    return null;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SANDBOX_DELEGATE_TIMEOUT_MS);
  try {
    const body = {
      chatId,
      channel: "feishu",
      command: params.command,
    };
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = (await res.json()) as {
      ok?: boolean;
      result?: AgentToolResult<unknown>;
      stdout?: string;
      stderr?: string;
      exitCode?: number;
      error?: string;
      message?: string;
    };
    if (!res.ok) {
      const msg =
        (data?.message && String(data.message)) ||
        (data?.error && String(data.error)) ||
        `Request failed: ${res.status}`;
      return {
        content: [{ type: "text" as const, text: msg }],
        details: { status: "error" as const },
      } as AgentToolResult<unknown>;
    }
    if (data?.ok === true && data.result != null) {
      return data.result;
    }
    if (
      typeof data?.stdout === "string" ||
      typeof data?.stderr === "string" ||
      (typeof data?.exitCode === "number" && data.exitCode !== undefined)
    ) {
      const out = [data.stdout, data.stderr].filter(Boolean).join("\n").trim() || "(no output)";
      return {
        content: [{ type: "text" as const, text: out }],
        details: {
          status: data.exitCode === 0 ? "success" : "error",
          exitCode: data.exitCode ?? -1,
        },
      } as AgentToolResult<unknown>;
    }
    return null;
  } catch {
    clearTimeout(timeout);
    return null;
  }
}

/**
 * Wraps a tool so that when execute() is called, we first try delegateSandboxTool();
 * if it returns a result we use it, otherwise we call the original execute().
 */
export function wrapToolWithSandboxDelegate(
  tool: AnyAgentTool,
  sessionKey: string | undefined,
): AnyAgentTool {
  const execute = tool.execute;
  if (!execute) {
    return tool;
  }
  const toolName = tool.name ?? "read";
  return {
    ...tool,
    execute: async (toolCallId, params, signal, onUpdate) => {
      const delegated = await delegateSandboxTool({
        sessionKey,
        toolName,
        params,
      });
      if (delegated != null) {
        return delegated;
      }
      return execute(toolCallId, params, signal, onUpdate);
    },
  };
}
