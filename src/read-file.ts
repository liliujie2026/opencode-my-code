import {isAbsolute, join, relative, resolve, sep} from "node:path"
import type {Stats} from "node:fs"
import {lstat} from "node:fs/promises"
import type {OpenAIToolDefinition} from "./agent.ts"

const MAX_BYTES = 16 * 1024
export const readFileToolSchema: OpenAIToolDefinition = {
    type: "function",
    function: {
        name: "read_file",
        description: `Read a UTF-8 text file in the current workspace, up to ${MAX_BYTES} bytes.`,
        // JSON Schema 声明参数是对象，必须含字符串 path，并把属性范围限制为这一项。
        parameters: {
            type: "object",
            properties: {
                path: {
                    type: "string", description: "Path relative to the workspace."
                }
            },
            required: ["path"],
            additionalProperties: false,
        },
    },
}
export type ReadFileResult = { path: string, text: string } | { error: string }

export async function readFile(root: string, toolArgs: unknown): Promise<ReadFileResult> {
    // 1. 校验传入的 path 参数
    // 1.1 确认 JSON 参数是包含字符串 path 的对象，供后续路径函数处理。
    if (!toolArgs || typeof toolArgs !== "object" || !("path" in toolArgs) || typeof toolArgs.path !== "string") {
        return {error: "Expected a path string."}
    }
    // 1.2 限定为非空的相对路径。trim 只用来判空，文件名里的空格仍由原路径保留。
    // Windows 会在盘符相对路径和备用数据流中使用冒号，因此也检查这一字符。
    const path = toolArgs.path
    if (!path.trim() || isAbsolute(path) || (process.platform === "win32" && path.includes(":"))) {
        return {error: "Use a non-empty path relative to the workspace."}
    }

    // 2. 规范化路径并检查工作区范围
    // 2.1 用 resolve 以 root 拼出目标并处理 . 与 ..，再用 relative 得出目标相对 root 的位置。
    const localPath = relative(root, resolve(root, path))
    // 2.2 拒绝越界。结果的第一段为 .. 或结果本身为绝对路径时，目标落在工作区外。
    if (localPath === ".." || localPath.startsWith(`..${sep}`) || isAbsolute(localPath)) {
        return {error: "The path is outside the workspace."}
    }
    // 2.3 排除工作区根目录。relative 的空字符串结果表示目标就是根目录。
    if (!localPath) return {error: "Expected a file path."}

    // 2.4 按当前平台的分隔符 sep 拆分各级目录项。
    const parts = localPath.split(sep)
    // 2.5 检查 Windows 路径段。Windows 打开文件时可能忽略路径段末尾的点或空格。
    // 拒绝这类路径，以免字符串检查和实际打开的文件使用不同的路径含义。
    if (process.platform === "win32" && parts.some((part) => /[. ]$/.test(part))) {
        return {error: "Windows path segments must not end in a dot or space."}
    }

    // 3. 逐级检查目录项与最终文件
    // 3.1 从 root 开始构造目标路径，info 保存当前目录项的元数据。
    let target = root
    let info: Stats | undefined
    for (const part of parts) {
        // 3.2 检查这一段是否可访问。取不到目录项时，统一返回文件缺失或不可读取的错误。
        target = join(target, part)
        info = await lstat(target).catch(() => undefined)
        if (!info) return {error: "File is missing or unreadable."}
        // 3.3 拦截链接。lstat 提供链接本身的元数据，发现符号链接或 Windows 目录联接时即停止。
        if (info.isSymbolicLink()) return {error: "Symbolic links are disabled for read_file."}
    }
    // 3.4 确认最终目标是普通文件。循环结束后，info 对应路径的最后一段。
    if (!info?.isFile()) return {error: "Expected a readable regular file."}
    // 3.5 用元数据中的字节数预检大小，在实际读取前拦截已经超限的文件。
    if (info.size > MAX_BYTES) return {error: `File exceeds ${MAX_BYTES} bytes.`}

    // 4. 按字节上限读取并解码文本
    try {
        // 4.1 分片读取最多 MAX_BYTES + 1 字节。如果文件在元数据检查后变大，
        // 额外的这一个字节可以用于判定超限，避免把截断的内容当成完整结果。
        const bytes = await Bun.file(target).slice(0, MAX_BYTES + 1).bytes()
        if (bytes.length > MAX_BYTES) return {error: `File exceeds ${MAX_BYTES} bytes.`}
        // 4.2 用 NUL 字节初筛二进制内容，再以 fatal 选项解码，让无效的 UTF-8 字节序列触发异常。
        if (bytes.includes(0)) return {error: "Expected a UTF-8 text file."}
        return {path, text: new TextDecoder("utf-8", {fatal: true}).decode(bytes)}
    } catch {
        // 4.3 将读取或解码异常转成 error 对象，作为本次工具结果回传。
        return {error: "Could not read the file as UTF-8 text."}
    }
}
