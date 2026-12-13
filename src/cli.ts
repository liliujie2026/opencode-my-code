import {type Model, runAgent} from "./agent.ts";
import {createChatModel} from "./chat-model.ts";


function configuredModel():Model {

    let baseUrl = process.env.AGENT_BASE_URL?.trim();
    if(!baseUrl){
        throw new Error("Missing environment variables 'AGENT_BASE_URL'.")
    }

    let model = process.env.AGENT_MODEL?.trim();
    if(!model){
        throw new Error("Missing environment variables 'AGENT_MODEL'.")
    }

    let apiKey = process.env.AGENT_API_KEY?.trim();
    if(!apiKey){
        throw new Error("Missing environment variables 'AGENT_API_KEY'.")
    }
    return createChatModel({baseUrl,model,apiKey})
}

async function main(arg: string[]) {

    const prompt = arg.join(" ").trim();

    if (!prompt){
        throw new Error("Provide a prompt.")
    }

    const answer = await runAgent({prompt,workDirector:process.cwd(),model:configuredModel()})
    console.log(answer)

}


try {
    await main(process.argv.slice(2))
} catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
}