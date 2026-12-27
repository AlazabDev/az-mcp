import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request, Response } from 'express';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { Server, createMcpHandler } from '@modelcontextprotocol/server';
import { getOAuthClientDao, getSystemConfigDao } from '../dao/index.js';
import {
  authenticateAdminMcpRequest,
  type AdminMcpPrincipal,
} from '../services/adminMcp/authenticator.js';
import { AdminToolError, validateArguments } from '../services/adminMcp/toolKit.js';
import { isHostedModeEnabled } from '../services/hostedMode.js';
import { logger } from '../utils/logger.js';
import { LEGACY_PROTOCOL_VERSIONS } from '../utils/mcpProtocol.js';
import {
  getPublicInstallBaseUrl,
  getPublicResourceUrl,
  getResourceMetadataUrl,
} from '../utils/protectedResource.js';
import { getPackageVersion } from '../utils/version.js';
import { AlazabError } from './errors.js';
import type { AlazabTool, ToolContext } from './work/tools.js';

export interface AlazabMcpEndpoint {
  handle: (req: Request, res: Response) => Promise<void>;
  close: () => Promise<void>;
}

const toResult = (data: unknown, isError = false) => ({
  content: [
    { type: 'text' as const, text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) },
  ],
  ...(isError ? { isError: true } : {}),
});

/** "admin via Claude": the account that signed in and the client it used. */
const describeActor = async (principal: AdminMcpPrincipal): Promise<string> => {
  const { user, authVia, actor, bearerKey } = principal;
  if (actor?.type === 'oauth_client') {
    const client = await getOAuthClientDao()
      .findByClientId(actor.id)
      .catch(() => null);
    // The name is chosen by the client itself: shown for orientation, never used for a decision.
    const name = (client?.name ?? actor.id).replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 40);
    return `${user.username} via ${name}`;
  }
  return `${user.username} (${bearerKey ? `key ${bearerKey.name}` : authVia})`;
};

/** An MCP endpoint for administrators only, served only while `isEnabled` says so. */
export const createAlazabMcpEndpoint = (options: {
  name: string;
  instructions: string;
  tools: readonly AlazabTool[];
  isEnabled: () => Promise<boolean>;
}): AlazabMcpEndpoint => {
  const { name, instructions, tools, isEnabled } = options;
  const requestContext = new AsyncLocalStorage<ToolContext>();
  let mcpHandler: ReturnType<typeof createMcpHandler> | undefined;
  let nodeHandler: ReturnType<typeof toNodeHandler> | undefined;

  const createServer = (): Server => {
    const context = requestContext.getStore();
    const server = new Server(
      { name, version: getPackageVersion() },
      {
        supportedProtocolVersions: LEGACY_PROTOCOL_VERSIONS,
        capabilities: { tools: {} },
        instructions,
      },
    );
    server.setRequestHandler('tools/list', async () => ({
      tools: tools.map(({ name: toolName, description, inputSchema, annotations }) => ({
        name: toolName,
        description,
        inputSchema: inputSchema as unknown as Record<string, unknown> & { type: 'object' },
        annotations,
      })),
    }));
    server.setRequestHandler('tools/call', async (request) => {
      const tool = tools.find((entry) => entry.name === request.params.name);
      if (!tool || !context) return toResult(`Unknown tool: ${request.params.name}`, true);
      try {
        return toResult(
          await tool.handler(validateArguments(tool.inputSchema, request.params.arguments), context),
        );
      } catch (error) {
        if (error instanceof AlazabError || error instanceof AdminToolError) {
          return toResult(error.message, true);
        }
        logger.error(`[${name}] tool failed`, { tool: tool.name, error: (error as Error).name });
        return toResult('The tool failed unexpectedly; see the hub logs.', true);
      }
    });
    return server;
  };

  const getNodeHandler = () => {
    if (!nodeHandler) {
      mcpHandler = createMcpHandler(async () => createServer(), {
        legacy: 'stateless',
        onerror: (error) => logger.error(`[${name}] MCP handler error:`, error.message),
      });
      nodeHandler = toNodeHandler(mcpHandler, {
        onerror: (error) => logger.error(`[${name}] node adapter error:`, error.message),
      });
    }
    return nodeHandler;
  };

  return {
    close: async () => {
      await mcpHandler?.close();
      mcpHandler = undefined;
      nodeHandler = undefined;
    },
    handle: async (req, res) => {
      try {
        const systemConfig = await getSystemConfigDao().get();
        if (
          isHostedModeEnabled() ||
          systemConfig?.routing?.skipAuth === true ||
          !(await isEnabled())
        ) {
          res.status(404).json({ error: 'not_found', error_description: 'Not found' });
          return;
        }
        const auth = await authenticateAdminMcpRequest(req, systemConfig);
        if (auth.status !== 'authenticated') {
          const metadata = getResourceMetadataUrl(getPublicResourceUrl(req, systemConfig));
          res.setHeader(
            'WWW-Authenticate',
            `Bearer error="invalid_token", resource_metadata="${metadata.replace(/["\\]/g, '')}"`,
          );
          res.status(401).json({ error: 'invalid_token', resource_metadata: metadata });
          return;
        }
        if (!auth.principal.user.isAdmin) {
          res.status(403).json({ error: 'forbidden', error_description: 'Administrators only' });
          return;
        }
        const actor = await describeActor(auth.principal);
        const baseUrl = getPublicInstallBaseUrl(req, systemConfig) ?? '';
        await requestContext.run({ actor, baseUrl }, () => getNodeHandler()(req, res, req.body));
      } catch (error) {
        logger.error(`[${name}] MCP request failed`, (error as Error).name);
        if (!res.headersSent) res.status(500).json({ error: 'server_error' });
      }
    },
  };
};
