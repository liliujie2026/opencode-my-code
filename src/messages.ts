export  type OpenAIToolCall = {
    "id": string,
    "type": string,
    "function": {
        "name": string,
        "arguments": string
    }
}
export type AssistantMessage = {
    role: "assistant", content: string | null, tool_calls?: OpenAIToolCall[]
}
type SystemMessage = {
    role: "system"; content: string
}
type UserMessage = {
    role: "user"; content: string
}
export type ToolMessage = {
    role: "tool"; tool_call_id: string; content: string
}
export type SessionMessage = UserMessage | AssistantMessage | ToolMessage

export type Message = SystemMessage | SessionMessage

export function isOpenAITool(toolCall: unknown): toolCall is OpenAIToolCall {
    return isRecord(toolCall) &&
        typeof toolCall.id === "string" &&
        toolCall.id.trim().length > 0 &&
        typeof toolCall.type === "string" &&
        isRecord(toolCall.function) &&
        typeof toolCall.function.name === "string" &&
        typeof toolCall.function.arguments === "string"
}

export function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === "object" && !Array.isArray(value)
}