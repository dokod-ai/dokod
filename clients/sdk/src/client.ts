import { httpServices } from "./transport/http.generated.js";
import { createGitHubConnectionClient } from "./github-connection/client.js";
import { createAccountClient } from "./account/client.js";
import { createComputerClient } from "./agent/computer.js";
import { createAssistantClient } from "./assistant/client.js";
import { createAutomationClient } from "./automation/client.js";
import { createBrowserClient } from "./browser/client.js";
import { createChannelClient } from "./channels/connections.js";
import { createConnectorClient } from "./connectors/client.js";
import { createCustomMCPClient } from "./custom-mcp/client.js";
import { createDriveClient } from "./drive/client.js";
import { createEnvironmentVariableClient } from "./environment-variable/client.js";
import { createInboxClient } from "./inbox/client.js";
import { createMemoryClient } from "./memory/client.js";
import { createAgentManageClient } from "./agent/management.js";
import { createAgentExecuteClient } from "./agent/execute.js";
import { createRealtimeClient } from "./realtime/client.js";
import { createPushClient } from "./push/client.js";
import { createSearchClient } from "./search/client.js";
import { createTaskActivityClient } from "./task-activity/client.js";
import { createThreadClient } from "./agent/threads.js";
import { createSkillClient } from "./skills/client.js";
import { createTransport, type DokodClientOptions } from "./transport/client.js";
import { createUploadClient } from "./resources/service.js";
import { createWorkspaceClient } from "./workspace/client.js";

/** Construction performs no requests, discovery, login or environment activation. */
export function createDokodClient(options: DokodClientOptions) {
  const { service, fromUser } = createTransport(options);
  const upload = createUploadClient(service(httpServices.upload, { redirect: "error" }));
  return {
    account: createAccountClient(service(httpServices.account)),
    computer: createComputerClient(service(httpServices.computer)),
    assistant: createAssistantClient(service(httpServices.assistant), fromUser),
    automation: createAutomationClient(service(httpServices.automation)),
    browser: createBrowserClient(service(httpServices.browser)),
    channel: createChannelClient(service(httpServices.channel)),
    connector: createConnectorClient(service(httpServices.connector)),
    customMCP: createCustomMCPClient(service(httpServices.customMCP)),
    drive: createDriveClient(service(httpServices.drive, { redirect: "error" })),
    environmentVariable: createEnvironmentVariableClient(service(httpServices.environmentVariable)),
    inbox: createInboxClient(service(httpServices.inbox)),
    gitHubConnection: createGitHubConnectionClient(service(httpServices.gitHubConnection)),
    memory: createMemoryClient(service(httpServices.memory)),
    agentManage: createAgentManageClient(service(httpServices.agentManage)),
    agentExecute: createAgentExecuteClient(service(httpServices.agentExecute), fromUser),
    push: createPushClient(service(httpServices.push)),
    realtime: createRealtimeClient(service(httpServices.realtime)),
    search: createSearchClient(service(httpServices.search)),
    taskActivity: createTaskActivityClient(service(httpServices.taskActivity)),
    thread: createThreadClient(service(httpServices.thread)),
    skill: createSkillClient(service(httpServices.skill), upload),
    upload,
    workspace: createWorkspaceClient(service(httpServices.workspace)),
  } satisfies Record<keyof typeof httpServices, unknown>;
}
export type DokodClient = ReturnType<typeof createDokodClient>;
export type { DokodClientOptions };
