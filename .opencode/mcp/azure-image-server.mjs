import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { randomUUID } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { z } from "zod"

const SERVER_DIR = path.dirname(fileURLToPath(import.meta.url))
const PROJECT_ROOT = path.resolve(SERVER_DIR, "../..")

const server = new McpServer({
  name: "azure-image",
  version: "1.0.0",
})

const sizeSchema = z.enum([
  "1024x1024",
  "1024x1536",
  "1536x1024",
])

const optionalSizeSchema = z.enum([
  "",
  "1024x1024",
  "1024x1536",
  "1536x1024",
])

server.tool(
  "generate_image",
  "Generate an image with an Azure OpenAI gpt-image deployment and save it to a local file.",
  {
    prompt: z.string().min(1).describe("The image generation prompt."),
    size: sizeSchema.default("1024x1024").describe("The output image size."),
    output_path: z
      .string()
      .default("")
      .describe("Path for the generated PNG file. Defaults to generated/azure-image-<id>.png."),
  },
  async ({ prompt, size, output_path }) => {
    const endpoint = readRequiredEnv("AZURE_OPENAI_ENDPOINT")
    const apiKey = readRequiredEnv("AZURE_OPENAI_API_KEY")
    const deployment = process.env.AZURE_OPENAI_IMAGE_DEPLOYMENT ?? "gpt-image-2"
    const apiVersion = process.env.AZURE_OPENAI_IMAGE_API_VERSION ?? "2025-04-01-preview"

    const baseUrl = endpoint.replace(/\/$/, "")
    const url = new URL(
      `${baseUrl}/openai/deployments/${encodeURIComponent(deployment)}/images/generations`,
    )
    url.searchParams.set("api-version", apiVersion)

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: deployment,
        prompt,
        size,
        n: 1,
      }),
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Azure image request failed: ${response.status} ${text}`)
    }

    const json = await response.json()
    const item = json.data?.[0]

    if (!item) {
      throw new Error(`Azure image response did not include data: ${JSON.stringify(json)}`)
    }

    const imageBytes = item.b64_json
      ? Buffer.from(item.b64_json, "base64")
      : await downloadImage(item.url)

    if (!imageBytes) {
      throw new Error(`Azure image response did not include b64_json or url: ${JSON.stringify(json)}`)
    }

    const resolvedPath = resolveProjectPath(
      output_path || `generated/azure-image-${randomUUID()}.png`,
    )
    await mkdir(path.dirname(resolvedPath), { recursive: true })
    await writeFile(resolvedPath, imageBytes)

    return {
      content: [
        {
          type: "text",
          text: `Image generated at ${resolvedPath}`,
        },
      ],
    }
  },
)

server.tool(
  "edit_image",
  "Edit an existing image with Azure OpenAI gpt-image deployment and save it to a local file. Supports optional inpainting masks.",
  {
    prompt: z.string().min(1).describe("The image edit prompt."),
    input_image_path: z
      .string()
      .min(1)
      .describe("Path to the source image to edit."),
    mask_image_path: z
      .string()
      .default("")
      .describe("Optional path to a mask image for inpainting. Transparent areas are edited."),
    size: optionalSizeSchema
      .default("")
      .describe("Optional output image size. Empty means model default/source aspect behavior."),
    output_path: z
      .string()
      .default("")
      .describe("Path for the edited PNG file. Defaults to generated/azure-image-edit-<id>.png."),
  },
  async ({ prompt, input_image_path, mask_image_path, size, output_path }) => {
    const endpoint = readRequiredEnv("AZURE_OPENAI_ENDPOINT")
    const apiKey = readRequiredEnv("AZURE_OPENAI_API_KEY")
    const deployment = process.env.AZURE_OPENAI_IMAGE_DEPLOYMENT ?? "gpt-image-2"
    const apiVersion = process.env.AZURE_OPENAI_IMAGE_API_VERSION ?? "2025-04-01-preview"

    const baseUrl = endpoint.replace(/\/$/, "")
    const url = new URL(
      `${baseUrl}/openai/deployments/${encodeURIComponent(deployment)}/images/edits`,
    )
    url.searchParams.set("api-version", apiVersion)

    const inputImageAbsolutePath = resolveProjectPath(input_image_path)
    const inputImageBytes = await readFile(inputImageAbsolutePath)

    const form = new FormData()
    form.set("model", deployment)
    form.set("prompt", prompt)
    form.set("n", "1")
    if (size) {
      form.set("size", size)
    }

    const inputMimeType = mimeTypeForPath(inputImageAbsolutePath)
    const inputFilename = path.basename(inputImageAbsolutePath)
    form.append(
      "image",
      new Blob([inputImageBytes], { type: inputMimeType }),
      inputFilename,
    )

    if (mask_image_path) {
      const maskImageAbsolutePath = resolveProjectPath(mask_image_path)
      const maskImageBytes = await readFile(maskImageAbsolutePath)
      const maskMimeType = mimeTypeForPath(maskImageAbsolutePath)
      const maskFilename = path.basename(maskImageAbsolutePath)
      form.append(
        "mask",
        new Blob([maskImageBytes], { type: maskMimeType }),
        maskFilename,
      )
    }

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "api-key": apiKey,
      },
      body: form,
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Azure image edit request failed: ${response.status} ${text}`)
    }

    const json = await response.json()
    const item = json.data?.[0]

    if (!item) {
      throw new Error(`Azure image edit response did not include data: ${JSON.stringify(json)}`)
    }

    const imageBytes = item.b64_json
      ? Buffer.from(item.b64_json, "base64")
      : await downloadImage(item.url)

    if (!imageBytes) {
      throw new Error(
        `Azure image edit response did not include b64_json or url: ${JSON.stringify(json)}`,
      )
    }

    const resolvedPath = resolveProjectPath(
      output_path || `generated/azure-image-edit-${randomUUID()}.png`,
    )
    await mkdir(path.dirname(resolvedPath), { recursive: true })
    await writeFile(resolvedPath, imageBytes)

    return {
      content: [
        {
          type: "text",
          text: `Image edited at ${resolvedPath}`,
        },
      ],
    }
  },
)

async function downloadImage(url) {
  if (!url) {
    return undefined
  }

  const response = await fetch(url)
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`Image download failed: ${response.status} ${text}`)
  }

  return Buffer.from(await response.arrayBuffer())
}

function readRequiredEnv(name) {
  const value = process.env[name]
  if (!value || /^\$\{[^}]+\}$/.test(value)) {
    throw new Error(`Missing ${name}`)
  }

  return value
}

function mimeTypeForPath(filePath) {
  const extension = path.extname(filePath).toLowerCase()
  if (extension === ".jpg" || extension === ".jpeg") {
    return "image/jpeg"
  }

  if (extension === ".webp") {
    return "image/webp"
  }

  return "image/png"
}

function resolveProjectPath(value) {
  if (path.isAbsolute(value)) {
    return value
  }

  return path.resolve(PROJECT_ROOT, value)
}

const transport = new StdioServerTransport()
await server.connect(transport)
