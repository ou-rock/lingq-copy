/**
 * Unit tests for EPUB parser
 * Validates: Requirements 1.2
 */

import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { parseEpub } from './epub-parser';

/**
 * Helper to create a minimal valid EPUB file as a Buffer.
 * EPUB is a ZIP archive with specific structure.
 */
async function createMinimalEpub(options: {
  chapters?: { id: string; filename: string; content: string }[];
  containerXml?: string;
  opfContent?: string;
  opfPath?: string;
} = {}): Promise<Buffer> {
  const zip = new JSZip();

  const opfPath = options.opfPath ?? 'OEBPS/content.opf';
  const chapters = options.chapters ?? [
    {
      id: 'chapter1',
      filename: 'chapter1.xhtml',
      content: `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>Chapter 1</title></head>
<body>
<h1>Chapter One</h1>
<p>Hello world. This is the first chapter.</p>
<p>It has multiple paragraphs.</p>
</body>
</html>`,
    },
  ];

  // META-INF/container.xml
  const containerXml = options.containerXml ?? `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${opfPath}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  zip.file('META-INF/container.xml', containerXml);

  // Build manifest and spine from chapters
  const manifestItems = chapters
    .map((ch) => `    <item id="${ch.id}" href="${ch.filename}" media-type="application/xhtml+xml"/>`)
    .join('\n');
  const spineItems = chapters
    .map((ch) => `    <itemref idref="${ch.id}"/>`)
    .join('\n');

  const opfContent = options.opfContent ?? `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata>
    <dc:title>Test Book</dc:title>
  </metadata>
  <manifest>
${manifestItems}
  </manifest>
  <spine>
${spineItems}
  </spine>
</package>`;

  zip.file(opfPath, opfContent);

  // Add chapter content files
  const opfDir = opfPath.substring(0, opfPath.lastIndexOf('/') + 1);
  for (const chapter of chapters) {
    zip.file(opfDir + chapter.filename, chapter.content);
  }

  // mimetype file (standard in EPUB)
  zip.file('mimetype', 'application/epub+zip');

  const buffer = await zip.generateAsync({ type: 'nodebuffer' });
  return buffer;
}

describe('EPUB Parser', () => {
  describe('parseEpub', () => {
    it('should extract text from a minimal valid EPUB', async () => {
      const epub = await createMinimalEpub();
      const text = await parseEpub(epub);

      expect(text).toContain('Chapter One');
      expect(text).toContain('Hello world. This is the first chapter.');
      expect(text).toContain('It has multiple paragraphs.');
    });

    it('should extract text from multiple chapters in spine order', async () => {
      const epub = await createMinimalEpub({
        chapters: [
          {
            id: 'ch1',
            filename: 'ch1.xhtml',
            content: `<html><body><p>First chapter content.</p></body></html>`,
          },
          {
            id: 'ch2',
            filename: 'ch2.xhtml',
            content: `<html><body><p>Second chapter content.</p></body></html>`,
          },
          {
            id: 'ch3',
            filename: 'ch3.xhtml',
            content: `<html><body><p>Third chapter content.</p></body></html>`,
          },
        ],
      });

      const text = await parseEpub(epub);

      // Verify order
      const firstIdx = text.indexOf('First chapter content.');
      const secondIdx = text.indexOf('Second chapter content.');
      const thirdIdx = text.indexOf('Third chapter content.');

      expect(firstIdx).toBeGreaterThanOrEqual(0);
      expect(secondIdx).toBeGreaterThan(firstIdx);
      expect(thirdIdx).toBeGreaterThan(secondIdx);
    });

    it('should strip HTML tags and return plain text', async () => {
      const epub = await createMinimalEpub({
        chapters: [
          {
            id: 'ch1',
            filename: 'ch1.xhtml',
            content: `<html><body>
              <h1>Title</h1>
              <p>Text with <b>bold</b> and <i>italic</i> and <a href="link">anchor</a>.</p>
              <p>Another <span class="highlight">highlighted</span> paragraph.</p>
            </body></html>`,
          },
        ],
      });

      const text = await parseEpub(epub);

      // Should contain text without HTML tags
      expect(text).toContain('Title');
      expect(text).toContain('Text with bold and italic and anchor.');
      expect(text).toContain('Another highlighted paragraph.');

      // Should NOT contain HTML tags
      expect(text).not.toContain('<b>');
      expect(text).not.toContain('<i>');
      expect(text).not.toContain('<a');
      expect(text).not.toContain('<span');
      expect(text).not.toContain('</');
    });

    it('should decode HTML entities', async () => {
      const epub = await createMinimalEpub({
        chapters: [
          {
            id: 'ch1',
            filename: 'ch1.xhtml',
            content: `<html><body><p>Tom &amp; Jerry said &quot;hello&quot; &lt;world&gt;</p></body></html>`,
          },
        ],
      });

      const text = await parseEpub(epub);

      expect(text).toContain('Tom & Jerry said "hello" <world>');
    });

    it('should remove script and style blocks', async () => {
      const epub = await createMinimalEpub({
        chapters: [
          {
            id: 'ch1',
            filename: 'ch1.xhtml',
            content: `<html>
<head><style>body { color: red; }</style></head>
<body>
<script>alert("hi");</script>
<p>Visible content only.</p>
<style>.hidden { display: none; }</style>
</body></html>`,
          },
        ],
      });

      const text = await parseEpub(epub);

      expect(text).toContain('Visible content only.');
      expect(text).not.toContain('alert');
      expect(text).not.toContain('color: red');
      expect(text).not.toContain('display: none');
    });

    it('should handle CJK content (Chinese/Japanese)', async () => {
      const epub = await createMinimalEpub({
        chapters: [
          {
            id: 'ch1',
            filename: 'ch1.xhtml',
            content: `<html><body>
<p>这是一段中文文本。</p>
<p>これは日本語のテキストです。</p>
</body></html>`,
          },
        ],
      });

      const text = await parseEpub(epub);

      expect(text).toContain('这是一段中文文本。');
      expect(text).toContain('これは日本語のテキストです。');
    });

    it('should throw an error for empty buffer', async () => {
      await expect(parseEpub(Buffer.alloc(0))).rejects.toThrow('文件内容为空');
    });

    it('should throw an error for null/undefined buffer', async () => {
      await expect(parseEpub(null as unknown as Buffer)).rejects.toThrow('文件内容为空');
    });

    it('should throw an error for invalid ZIP data', async () => {
      const invalidBuffer = Buffer.from('this is not a zip file');
      await expect(parseEpub(invalidBuffer)).rejects.toThrow('无法解压文件');
    });

    it('should throw an error for ZIP without container.xml', async () => {
      const zip = new JSZip();
      zip.file('random.txt', 'some content');
      const buffer = await zip.generateAsync({ type: 'nodebuffer' });

      await expect(parseEpub(buffer)).rejects.toThrow('缺少META-INF/container.xml');
    });

    it('should throw an error when no content files are found in spine', async () => {
      const zip = new JSZip();

      zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`);

      // OPF with empty spine
      zip.file('content.opf', `<?xml version="1.0"?>
<package><manifest></manifest><spine></spine></package>`);

      const buffer = await zip.generateAsync({ type: 'nodebuffer' });
      await expect(parseEpub(buffer)).rejects.toThrow('未找到任何内容文件');
    });

    it('should handle EPUB with nested directory structure', async () => {
      const zip = new JSZip();

      zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>`);

      zip.file('OEBPS/content.opf', `<?xml version="1.0"?>
<package>
  <manifest>
    <item id="ch1" href="Text/chapter1.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`);

      zip.file('OEBPS/Text/chapter1.xhtml', `<html><body><p>Nested chapter content.</p></body></html>`);

      const buffer = await zip.generateAsync({ type: 'nodebuffer' });
      const text = await parseEpub(buffer);

      expect(text).toContain('Nested chapter content.');
    });

    it('should skip spine items that reference missing files gracefully', async () => {
      const zip = new JSZip();

      zip.file('META-INF/container.xml', `<?xml version="1.0"?>
<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>`);

      zip.file('content.opf', `<?xml version="1.0"?>
<package>
  <manifest>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="missing.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch3" href="chapter3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
    <itemref idref="ch3"/>
  </spine>
</package>`);

      zip.file('chapter1.xhtml', `<html><body><p>Chapter 1 text.</p></body></html>`);
      // ch2 (missing.xhtml) deliberately not added
      zip.file('chapter3.xhtml', `<html><body><p>Chapter 3 text.</p></body></html>`);

      const buffer = await zip.generateAsync({ type: 'nodebuffer' });
      const text = await parseEpub(buffer);

      expect(text).toContain('Chapter 1 text.');
      expect(text).toContain('Chapter 3 text.');
    });

    it('should handle numeric HTML entities', async () => {
      const epub = await createMinimalEpub({
        chapters: [
          {
            id: 'ch1',
            filename: 'ch1.xhtml',
            content: `<html><body><p>&#72;&#101;&#108;&#108;&#111; &#x57;&#x6F;&#x72;&#x6C;&#x64;</p></body></html>`,
          },
        ],
      });

      const text = await parseEpub(epub);

      // &#72;&#101;&#108;&#108;&#111; = "Hello"
      // &#x57;&#x6F;&#x72;&#x6C;&#x64; = "World"
      expect(text).toContain('Hello World');
    });
  });
});
