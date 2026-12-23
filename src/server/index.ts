import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MistakeDatabase } from "./db.js";
import { MarkdownMirror } from "./markdown-mirror.js";
import { registerMistakeStudioTools } from "./tools.js";
import { resolveDataDir } from "./utils.js";

async function main() {
  const dataDir = resolveDataDir();
  const db = await MistakeDatabase.open(dataDir);
  const mirror = new MarkdownMirror(db);

  const server = new McpServer({
    name: "mistake-studio",
    version: "1.0.0",
  });

  registerMistakeStudioTools(server, db, mirror);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[mistake-studio] MCP server running on stdio (dataDir=${dataDir})`);

  const shutdown = () => {
    try {
      db.close();
    } catch (err) {
      console.error("[mistake-studio] shutdown error:", err);
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[mistake-studio] fatal startup error:", err);
  process.exit(1);
});
