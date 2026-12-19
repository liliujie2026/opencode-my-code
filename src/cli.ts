import {type AgentInput, type Model, runAgent} from "./agent.ts"
import {createChatModel} from "./chat-model.ts"
import {openSessionStore} from "./session-store.ts"
import type {OpenAIToolCall} from "./messages.ts"

function parseArgs(args: string[]) {


    if (args[0] === "--help" || args[0] === "-h") {
        return {action: "help"} as const
    }

    if (args[0] === "--list") {
        if (args.length > 1) {
            throw new Error("Use --list without a prompt. ")
        }
        return {action: "list"} as const
    }

    let sessionCommand = args[0] === "--session"

    if (!sessionCommand && args[0]?.startsWith("--")) {
        throw new Error("Unknown option. Use --help for usage. ")
    }


    let sessionId = sessionCommand ? (args[1]?.trim()) : undefined
    if (sessionCommand && !sessionId) {
        throw new Error("Provide a session ID after --session. ")
    }
    let prompt = args.slice(sessionCommand ? 2 : 0).join(" ").trim()
    if (!prompt) {
        throw new Error("Provide a prompt. ")
    }
    return {action: "ask", sessionId, prompt} as const


}

function toolLog(toolCall: OpenAIToolCall) {
    console.log(`[tool_call] ${JSON.stringify(toolCall.function.name)}`)

}

function configuredModel(): Model {

    let baseUrl = process.env.AGENT_BASE_URL?.trim()
    if (!baseUrl) {
        throw new Error("Missing environment variables 'AGENT_BASE_URL'.")
    }

    let model = process.env.AGENT_MODEL?.trim()
    if (!model) {
        throw new Error("Missing environment variables 'AGENT_MODEL'.")
    }

    let apiKey = process.env.AGENT_API_KEY?.trim()
    if (!apiKey) {
        throw new Error("Missing environment variables 'AGENT_API_KEY'.")
    }
    return createChatModel({baseUrl, model, apiKey})
}

async function main(args: string[]) {
    let command = parseArgs(args)
    if (command.action === "help") {
        console.log('用法\n  bun run agent "你的问题"\n  bun run agent --session <ID> "继续提问"\n  bun run agent --list')
        return
    }


    let dataDir = process.env.AGENT_DATA_DIR?.trim()
    let sessionStore = openSessionStore(process.cwd(), dataDir ? dataDir : undefined)

    try {
        if (command.action === "list") {
            console.log(`id\tmessage_count\tupdated_time`)

            let sessionRecords = sessionStore.list()
            for (let sessionRecord of sessionRecords) {
                console.log(`${sessionRecord.id}\t${sessionRecord.messageCount}\t${new Date(sessionRecord.updatedAt)}`)
            }

            return
        }
        let session = sessionStore.load(command.sessionId)

        let input:AgentInput = {
            prompt: command.prompt,
            history: session.history,
            workDirector: process.cwd(),
            model: configuredModel(),
            beforeToolCall:toolLog
        }
        const turn = await runAgent(input)
        sessionStore.save(session, turn)
        console.log(turn.answer)
    } finally {
        sessionStore.close()
    }
}

try {
    await main(process.argv.slice(2))
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
}