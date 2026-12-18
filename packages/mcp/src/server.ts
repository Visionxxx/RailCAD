#!/usr/bin/env -S npx tsx
import { BridgeServer } from './bridge';
import { McpServer } from './mcp';
import { CONVENTIONS, createTools } from './tools';

/**
 * Starter MCP-tjenesten for RailCAD (stdio). Registrer i Claude Code med f.eks.:
 *   claude mcp add railcad -- npx tsx /full/sti/til/RailCAD/packages/mcp/src/server.ts
 * Portnummer kan settes med RAILCAD_MCP_PORT (standard 47821).
 */
async function main() {
  const envPort = Number(process.env.RAILCAD_MCP_PORT);
  const bridge = new BridgeServer(envPort > 0 ? { port: envPort } : {});
  await bridge.start();
  process.stderr.write(
    `RailCAD MCP: kobling på 127.0.0.1:${bridge.port}, parkode ${bridge.code}\n`,
  );
  const server = new McpServer(
    { name: 'railcad', version: '0.1.0' },
    createTools(bridge),
    `RailCAD MCP lar deg lese og bygge i et RailCAD-prosjekt som brukeren har åpent i nettleseren. ${CONVENTIONS} ` +
      'Start med railcad_status og get_project. Se på tegningen med screenshot. Hver endring kan angres av brukeren. ' +
      'Ikke regelverkskontrollert; sporveksler er delvis verifisert.',
  );
  const shutdown = () => {
    void bridge.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  await server.listen(process.stdin, process.stdout);
  shutdown();
}

main().catch((e) => {
  process.stderr.write(`RailCAD MCP: ${(e as Error).message}\n`);
  process.exit(1);
});
