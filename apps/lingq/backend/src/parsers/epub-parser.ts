/**
 * EPUB parser implementation
 * Extracts text content from EPUB files for tokenization.
 *
 * EPUB files are ZIP archives containing:
 * - META-INF/container.xml → points to the content.opf (root file)
 * - content.opf → lists spine items (reading order of XHTML content files)
 * - XHTML content files → actual text content
 *
 * Validates: Requirements 1.2
 */

import JSZip from 'jszip';

/**
 * Strips all HTML/XML tags from text content, leaving only plain text.
 */
function stripHtmlTags(html: string): string {
  return html.replace(/<[^>]+>/g, '');
}

/**
 * Decodes common HTML entities to their text equivalents.
 */
function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&nbsp;/g, ' ');
}

/**
 * Extracts text content from an XHTML/HTML string.
 * Strips tags, decodes entities, and normalizes whitespace.
 */
function extractTextFromHtml(html: string): string {
  // Remove script and style blocks entirely
  let cleaned = html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '');
  cleaned = cleaned.replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');

  // Replace block-level elements with newlines for paragraph separation
  cleaned = cleaned.replace(/<\/(p|div|h[1-6]|li|tr|br\s*\/?)>/gi, '\n');
  cleaned = cleaned.replace(/<br\s*\/?>/gi, '\n');

  // Strip remaining tags
  cleaned = stripHtmlTags(cleaned);

  // Decode HTML entities
  cleaned = decodeHtmlEntities(cleaned);

  // Normalize whitespace: collapse multiple spaces/tabs on same line, preserve newlines
  cleaned = cleaned
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n');

  return cleaned;
}

/**
 * Resolves a relative path against a base directory path.
 * E.g., resolveRelativePath('OEBPS/content.opf', '../Text/chapter1.xhtml') → 'OEBPS/Text/chapter1.xhtml'
 */
function resolveRelativePath(basePath: string, relativePath: string): string {
  // Get the directory of the base path
  const lastSlash = basePath.lastIndexOf('/');
  const baseDir = lastSlash >= 0 ? basePath.substring(0, lastSlash + 1) : '';

  // Resolve relative path components
  const parts = (baseDir + relativePath).split('/');
  const resolved: string[] = [];

  for (const part of parts) {
    if (part === '..') {
      resolved.pop();
    } else if (part !== '.' && part !== '') {
      resolved.push(part);
    }
  }

  return resolved.join('/');
}

/**
 * Parses the META-INF/container.xml to find the path to the root file (content.opf).
 */
function parseContainerXml(containerXml: string): string {
  // Look for: <rootfile full-path="..." .../>
  const match = containerXml.match(/full-path\s*=\s*"([^"]+)"/);
  if (!match) {
    throw new Error('EPUB解析失败：无法在container.xml中找到rootfile路径');
  }
  return match[1];
}

/**
 * Parses the content.opf file to extract the spine reading order and manifest items.
 * Returns the file paths of content documents in spine order.
 */
function parseContentOpf(opfContent: string, opfPath: string): string[] {
  // Extract manifest items: <item id="..." href="..." media-type="..."/>
  const manifestItems = new Map<string, string>();
  const itemRegex = /<item\s[^>]*?id\s*=\s*"([^"]+)"[^>]*?href\s*=\s*"([^"]+)"[^>]*?>/gi;
  let itemMatch: RegExpExecArray | null;

  while ((itemMatch = itemRegex.exec(opfContent)) !== null) {
    manifestItems.set(itemMatch[1], itemMatch[2]);
  }

  // Also try reversed attribute order (href before id)
  const itemRegex2 = /<item\s[^>]*?href\s*=\s*"([^"]+)"[^>]*?id\s*=\s*"([^"]+)"[^>]*?>/gi;
  while ((itemMatch = itemRegex2.exec(opfContent)) !== null) {
    if (!manifestItems.has(itemMatch[2])) {
      manifestItems.set(itemMatch[2], itemMatch[1]);
    }
  }

  // Extract spine order: <itemref idref="..."/>
  const spineItems: string[] = [];
  const spineRegex = /<itemref\s[^>]*?idref\s*=\s*"([^"]+)"[^>]*?\/?>/gi;
  let spineMatch: RegExpExecArray | null;

  while ((spineMatch = spineRegex.exec(opfContent)) !== null) {
    spineItems.push(spineMatch[1]);
  }

  // Resolve spine item IDs to file paths
  const filePaths: string[] = [];
  for (const idref of spineItems) {
    const href = manifestItems.get(idref);
    if (href) {
      const resolvedPath = resolveRelativePath(opfPath, href);
      filePaths.push(resolvedPath);
    }
  }

  return filePaths;
}

/**
 * Parses an EPUB file buffer and extracts all text content as plain text.
 *
 * @param fileBuffer - The EPUB file content as a Buffer
 * @returns The extracted plain text content
 * @throws Error if the file cannot be parsed as a valid EPUB
 */
export async function parseEpub(fileBuffer: Buffer): Promise<string> {
  if (!fileBuffer || fileBuffer.length === 0) {
    throw new Error('EPUB解析失败：文件内容为空');
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(fileBuffer);
  } catch {
    throw new Error('EPUB解析失败：无法解压文件，文件可能已损坏或不是有效的EPUB格式');
  }

  // Step 1: Read META-INF/container.xml
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('EPUB解析失败：缺少META-INF/container.xml，不是有效的EPUB文件');
  }

  const containerXml = await containerFile.async('string');
  const opfPath = parseContainerXml(containerXml);

  // Step 2: Read the OPF file
  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error(`EPUB解析失败：找不到内容描述文件 ${opfPath}`);
  }

  const opfContent = await opfFile.async('string');

  // Step 3: Parse OPF to get spine items in reading order
  const contentFilePaths = parseContentOpf(opfContent, opfPath);

  if (contentFilePaths.length === 0) {
    throw new Error('EPUB解析失败：未找到任何内容文件');
  }

  // Step 4: Read and extract text from each content file in spine order
  const textParts: string[] = [];

  for (const filePath of contentFilePaths) {
    const file = zip.file(filePath);
    if (!file) continue; // Skip missing files

    const htmlContent = await file.async('string');
    const text = extractTextFromHtml(htmlContent);

    if (text.trim().length > 0) {
      textParts.push(text);
    }
  }

  if (textParts.length === 0) {
    throw new Error('EPUB解析失败：未能从文件中提取任何文本内容');
  }

  return textParts.join('\n\n');
}
