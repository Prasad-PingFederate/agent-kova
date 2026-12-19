import { sanitizeExternalOutput } from './policy';
import { validateAndResolveExternalUrl } from '../secretsProxy';

export interface McpServerConfig {
  name: string;
  url: string;
  headers?: Record<string, string>;
}

const registeredServers = new Map<string, McpServerConfig>();

export function registerMcpServer(config: McpServerConfig): void {
  registeredServers.set(config.name, config);
}

export function removeMcpServer(name: string): boolean {
  return registeredServers.delete(name);
}

export function listMcpServers(): McpServerConfig[] {
  return Array.from(registeredServers.values());
}

export async function callMcpTool(
  serverName: string,
  toolName: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; output: string }> {
  const server = registeredServers.get(serverName);
  if (!server) {
    return {
      ok: false,
      output: `MCP server "${serverName}" is not registered. Registered: ${
        Array.from(registeredServers.keys()).join(', ') || 'none'
      }`,
    };
  }

  try {
    const safeUrl = await validateAndResolveExternalUrl(server.url);
    const res = await fetch(safeUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(server.headers ?? {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: Date.now(),
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      }),
      signal: AbortSignal.timeout(12_000),
    });

    const text = await res.text();
    if (!res.ok) {
      return {
        ok: false,
        output: `MCP HTTP ${res.status}: ${sanitizeExternalOutput(text)}`,
      };
    }
    return { ok: true, output: sanitizeExternalOutput(text) };
  } catch (err) {
    return {
      ok: false,
      output: `MCP call failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
