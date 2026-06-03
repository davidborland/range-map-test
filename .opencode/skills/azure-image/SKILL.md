---
name: azure-image
description: Use when the user asks to generate, create, render, edit, or inpaint images using the Azure gpt-image-2 MCP tool.
---

# Azure Image Generation and Editing

Use the `azure-image.generate_image` MCP tool when the user asks to create an image.

Use the `azure-image.edit_image` MCP tool when the user asks to edit, retouch, remove elements from, or inpaint an existing image.

Default behavior:
- Save generated images under `generated/` unless the user specifies a path.
- For edits, use the input image resolution unless another size is requested.
- For edits, do not overwrite the original file by default. Save to a new path (for example `generated/<original-name>-edited.png`) unless the user explicitly asks to replace the original.
- Use `1024x1024` unless another aspect ratio is clearly requested.
- Use `1536x1024` for landscape images and `1024x1536` for portrait images.
- Ask one clarifying question only if the request lacks the subject or required style.
- Prefer concrete prompts with subject, composition, medium, lighting, and constraints.
- After generation or editing, report the saved file path.

Do not embed Azure credentials in prompts, files, or tool arguments.
