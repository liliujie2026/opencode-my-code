import type {AssistantMessage, Model, OpenAIToolCall} from "./agent.ts";

type ChatModelConfig = { baseUrl: string, model: string, apiKey: string };

export function createChatModel(config: ChatModelConfig): Model {

    let endpoint = new URL(config.baseUrl);

    if (!["https:", "http:"].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
        throw new Error("AGENT_BASE_URL must be an HTTP(S) API base URL without credentials, query, or fragment.");
    }

    endpoint.pathname = `${endpoint.pathname.replace(/[\/$]/, "")}/chat/completions`;
    let requestHeaders = new Headers(
        {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${config.apiKey}`
        }
    )

    return async (messages, tools): Promise<AssistantMessage> => {

        let response = await fetch(endpoint, {
            method: "POST",
            headers: requestHeaders,
            body: JSON.stringify({model: config.model, messages, tools, stream: false}),
            redirect: "error",
            signal: AbortSignal.timeout(60_000)

        });

        if (!response.ok) {
            throw new Error(`The model API returned HTTP ${response.status}.`)
        }

        let payload = await response.json();

        return parseAssistantResponse(payload)
    }
}

function parseAssistantResponse(payload: unknown): AssistantMessage {

    const choices = isRecord(payload) ? payload.choices : undefined

    let choice = Array.isArray(choices) ? choices[0] : undefined
    if (!isRecord(choice) || !isRecord(choice.message) || choice.message.role !== "assistant") {
        throw new Error("The model API response has no assistant message.")
    }
    let finishReason = choice.finish_reason;
    if (typeof finishReason === "string" && finishReason !== "stop" && finishReason !== "tool_calls") {
        throw new Error(`The model stopped with finish_reason ${finishReason}.`)
    }

    let {role, content,tool_calls} = choice.message

    if (content == null || typeof content !== "string") {
        throw new Error("The model API returned invalid assistant content.")
    }


    const assistantMessage: AssistantMessage = {
        role, content
    }
    if (finishReason === "tool_calls") {
        if (tool_calls == null || !Array.isArray(tool_calls) || tool_calls.length < 1 || !tool_calls.every(isOpenAITool)) {
            throw new Error("The model API returned invalid tool calls.")
        }
        assistantMessage.toolCalls = tool_calls
    }

    return assistantMessage

}

function isOpenAITool(toolCall: unknown): toolCall is OpenAIToolCall {
    return isRecord(toolCall)&&
        typeof toolCall.id=== "string"&&
        typeof toolCall.type === "string" &&
        isRecord(toolCall.function) &&
        typeof toolCall.function.name === "string" &&
        typeof toolCall.function.arguments === "string"
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === "object" && !Array.isArray(value)
}