import {Database, type Changes} from "bun:sqlite"
import * as path from "node:path"
import {join} from "node:path"
import {mkdirSync} from "node:fs"
import {homedir} from "node:os"
import {isOpenAITool, isRecord, type SessionMessage} from "./messages"
import type {AgentTurn} from "./agent.ts"

type Session = {
    id: string,
    history: readonly SessionMessage[]
}
type SessionStore = {
    load: (sessionId?: string) => Session,
    list: () => SessionInfo[],
    save: (session: Session, turn: AgentTurn) => void,
    close: () => void
}
type SessionInfo = {
    id: string, messageCount: number, updatedAt: number
}

function decodeSessionMessage(data: string): SessionMessage {
    let message: unknown = JSON.parse(data)

    if (!isRecord(message)) {
        throw new Error("Invalid session message. ")
    }

    const {role, content, tool_calls, tool_call_id} = message

    if (role === "user" && typeof content === "string") {
        return {role, content}
    }

    if (role === "tool" && typeof content === "string" && typeof tool_call_id === "string" && tool_call_id) {
        return {role, content, tool_call_id}
    }

    if (role === "assistant" && (content === null || typeof content === "string")) {
        let noCall = !tool_calls || (Array.isArray(tool_calls) && tool_calls.length === 0)

        if (noCall && content?.trim()) {
            return {role, content}
        }

        if (Array.isArray(tool_calls) && tool_calls.length > 0 && tool_calls.every(isOpenAITool)) {
            return {role, content, tool_calls}
        }

    }

    throw new Error("Invalid session message. ")


}

export function openSessionStore(workDir: string, dataDir: string = join(homedir(), ".opencode-codex-code")): SessionStore {

    mkdirSync(dataDir, {
        recursive: true,
        mode: 0o777
    })
    let sessionPath = path.join(dataDir, "session.sqlite")
    let db = new Database(sessionPath, {
        create: true, strict: true
    })
    try {
        db.run(`
            PRAGMA foreign_keys = ON;
            PRAGMA busy_timeout = 3000;
            CREATE TABLE IF NOT EXISTS session (
                id TEXT PRIMARY KEY,
                directory TEXT NOT NULL,
                message_count INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS session_message (
                session_id TEXT NOT NULL REFERENCES session(id),
                seq INTEGER NOT NULL,
                data TEXT NOT NULL CHECK (json_valid(data)),
                PRIMARY KEY (session_id, seq)
            );
        `)
    } catch (error) {
        db.close()
        throw error
    }

    function load(sessionId?: string): Session {

        if (!sessionId) {
            return {id: crypto.randomUUID(), history: []}
        }

        let session = db.query<{ messageCount: number }, [string, string]>(`
            select message_count AS messageCount
            from session
            where id = ?
              and directory = ?
        `).get(sessionId, workDir)

        if (!session) {
            throw new Error("Session not found in the workspace. Use --list to check the ID. ")
        }

        let sessionMessageList = db.query<{ data: string }, [string, number]>(`
            select data
            from session_message
            where session_id = ?
              and seq <= ?
            order by seq
        `).all(sessionId, session.messageCount)
        if (sessionMessageList.length !== session.messageCount) {
            throw new Error("Incomplete session history. ")
        }

        let history = sessionMessageList.map((sessionMessage) => decodeSessionMessage(sessionMessage.data))


        return {id: sessionId, history}

    }

    function list() {

        return db.query<SessionInfo, [string]>(`
            select id, message_count AS messageCount, updated_at AS updatedAt
            from session
            where directory = ?
            order by updatedAt desc
        `).all(workDir)

    }

    const save = db.transaction(
        (session: Session, turn: AgentTurn) => {

            let previousLength = session.history.length
            let addedLength = turn.sessionMessages.length + previousLength
            if (previousLength === 0) {
                db.query<never, [string, string, number, number]>(`
                    insert into session(id, directory, message_count, updated_at)
                    values (?, ?, ?, ?)
                `).run(session.id, workDir, addedLength, Date.now())
            } else {
                let changes: Changes = db.query<never, [number, number, string, string, number]>(`
                    update session
                    set message_count=?,
                        updated_at=?
                    where id = ?
                      and directory = ?
                      and message_count = ?
                `).run(addedLength, Date.now(), session.id, workDir, previousLength)
                if (changes.changes !== 1) {
                    throw new Error("Session Changes and Updating session fails. ")
                }
            }

            let insert = db.query<never, [string, number, string]>(`
                insert into session_message(session_id, seq, data)
                values (?, ?, ?)
            `)
            let sessionMessages: SessionMessage[] = turn.sessionMessages
            for (const [i, sessionMessage] of sessionMessages.entries()) {
                insert.run(session.id, previousLength + 1 + i, JSON.stringify(sessionMessage))
            }


        }
    )

    return {load, list, save, close: () => db.close()}


}