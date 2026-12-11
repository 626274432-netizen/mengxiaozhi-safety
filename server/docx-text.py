#!/usr/bin/env python3
"""Bounded local DOCX text extraction. No DOM, archive extraction or network access."""
import json
import os
import sys
import zipfile
from xml.parsers import expat

MAX_FILE_BYTES = 15 * 1024 * 1024
MAX_XML_BYTES = 64 * 1024 * 1024
MAX_CHARS = 600000
MAX_SEGMENTS = 12000
MAX_SEGMENT_CHARS = 100000
WORD_NAMESPACES = {
    'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
    'http://purl.oclc.org/ooxml/wordprocessingml/main',
}


def word_name(name):
    namespace, _, local = name.rpartition('}')
    return local if namespace in WORD_NAMESPACES else ''


def text_units(value):
    # Match JavaScript string limits, including supplementary Unicode characters.
    return len(value.encode('utf-16-le')) // 2


def clip_text(value, units):
    return value.encode('utf-16-le')[:max(0, units) * 2].decode('utf-16-le', errors='ignore')


class Extractor:
    def __init__(self):
        self.segments = []
        self.characters = 0
        self.paragraphs = []
        self.tables = []
        self.paragraph_count = 0
        self.table_count = 0
        self.row_count = 0
        self.drawings = 0
        self.textboxes = 0
        self.deleted_regions = 0
        self.deleted_depth = 0
        self.text_depth = 0
        self.depth = 0
        self.body_depth = None
        self.body_seen = False
        self.truncated = False

    def append(self, frame, value):
        if not value:
            return
        remaining = MAX_SEGMENT_CHARS - frame['size']
        if text_units(value) > remaining:
            self.truncated = True
            value = clip_text(value, remaining)
        if value:
            frame['parts'].append(value)
            frame['size'] += text_units(value)

    def emit(self, locator, value):
        value = value.replace('\x00', '').strip()
        if not value:
            return
        if len(self.segments) >= MAX_SEGMENTS:
            self.truncated = True
            return
        remaining = MAX_CHARS - self.characters
        if text_units(value) > remaining:
            self.truncated = True
            value = clip_text(value, remaining)
        if value:
            self.characters += text_units(value)
            self.segments.append({'locator': locator, 'text': value})

    def start(self, name, attrs):
        self.depth += 1
        if self.depth > 256:
            raise ValueError('XML nesting limit exceeded')
        local = word_name(name)
        if local == 'body':
            if self.body_seen:
                raise ValueError('Multiple document bodies are not accepted')
            self.body_seen = True
            self.body_depth = self.depth
        if self.body_depth is None:
            return
        if local == 'del':
            self.deleted_depth += 1
            self.deleted_regions += 1
        if local == 'tbl':
            self.table_count += 1
            self.tables.append({'number': self.table_count, 'row_number': 0, 'row': None})
        elif local == 'tr' and self.tables:
            table = self.tables[-1]
            table['row_number'] += 1
            self.row_count += 1
            table['row'] = {'cells': [], 'cell': None, 'size': 0}
        elif local == 'tc' and self.tables and self.tables[-1]['row'] is not None:
            self.tables[-1]['row']['cell'] = {'parts': [], 'size': 0}
        elif local == 'p':
            self.paragraph_count += 1
            row = self.tables[-1]['row'] if self.tables else None
            self.paragraphs.append({'number': self.paragraph_count, 'parts': [], 'size': 0, 'cell': row['cell'] if row else None})
        elif local == 't':
            self.text_depth += 1
        elif local in ('tab', 'br', 'cr') and self.paragraphs and not self.deleted_depth:
            self.append(self.paragraphs[-1], '\t' if local == 'tab' else '\n')
        elif local in ('drawing', 'pict', 'object'):
            self.drawings += 1
        elif local == 'txbxContent':
            self.textboxes += 1

    def end(self, name):
        local = word_name(name)
        if self.body_depth is not None:
            if local == 't':
                self.text_depth = max(0, self.text_depth - 1)
            elif local == 'p' and self.paragraphs:
                paragraph = self.paragraphs.pop()
                value = ''.join(paragraph['parts']).strip()
                if paragraph['cell'] is not None:
                    if value:
                        if paragraph['cell']['parts']:
                            self.append(paragraph['cell'], '\n')
                        self.append(paragraph['cell'], value)
                else:
                    self.emit('段落{}'.format(paragraph['number']), value)
            elif local == 'tc' and self.tables and self.tables[-1]['row'] is not None:
                row = self.tables[-1]['row']
                if row['cell'] is not None:
                    value = ''.join(row['cell']['parts']).strip()
                    separator_size = 3 if row['cells'] else 0
                    remaining = MAX_SEGMENT_CHARS - row['size'] - separator_size
                    if text_units(value) > remaining:
                        self.truncated = True
                        value = clip_text(value, remaining)
                    row['cells'].append(value)
                    row['size'] += text_units(value) + separator_size
                    row['cell'] = None
                if len(row['cells']) > 1000:
                    raise ValueError('Table cell count limit exceeded')
            elif local == 'tr' and self.tables:
                table = self.tables[-1]
                if table['row'] is not None:
                    cells = table['row']['cells']
                    if any(cells):
                        # Empty cells are retained so column positions remain visible.
                        self.emit('表格{}·行{}'.format(table['number'], table['row_number']), ' | '.join(cells))
                    table['row'] = None
            elif local == 'tbl' and self.tables:
                self.tables.pop()
            elif local == 'del':
                self.deleted_depth = max(0, self.deleted_depth - 1)
            elif local == 'body':
                self.body_depth = None
        self.depth -= 1

    def data(self, value):
        if self.body_depth is not None and self.text_depth and self.paragraphs and not self.deleted_depth:
            self.append(self.paragraphs[-1], value)


def forbid_declaration(*args):
    raise ValueError('DTD and entity declarations are not accepted')


def extract(file):
    if os.path.getsize(file) > MAX_FILE_BYTES:
        raise ValueError('Original file size limit exceeded')
    state = Extractor()
    with zipfile.ZipFile(file, 'r') as archive:
        entries = archive.infolist()
        if len(entries) > 5000:
            raise ValueError('Archive entry count limit exceeded')
        originals = [entry for entry in entries if entry.filename == 'word/document.xml']
        if len(originals) != 1:
            raise ValueError('A single word/document.xml part is required')
        document = originals[0]
        if document.file_size > MAX_XML_BYTES or document.flag_bits & 1:
            raise ValueError('Document XML exceeds the limit or is encrypted')
        auxiliary = [entry.filename for entry in entries if entry.filename.startswith(('word/header', 'word/footer', 'word/footnotes', 'word/endnotes', 'word/comments')) and entry.filename.endswith('.xml')]
        parser = expat.ParserCreate(namespace_separator='}')
        parser.StartElementHandler = state.start
        parser.EndElementHandler = state.end
        parser.CharacterDataHandler = state.data
        parser.StartDoctypeDeclHandler = forbid_declaration
        parser.EntityDeclHandler = forbid_declaration
        parser.ExternalEntityRefHandler = forbid_declaration
        bytes_read = 0
        with archive.open(document, 'r') as source:
            while True:
                block = source.read(65536)
                if not block:
                    break
                bytes_read += len(block)
                if bytes_read > MAX_XML_BYTES:
                    raise ValueError('Expanded XML size limit exceeded')
                parser.Parse(block, False)
            parser.Parse(b'', True)
        if not state.body_seen:
            raise ValueError('A Word document body is required')
    warnings = []
    if state.truncated:
        warnings.append('DOCX正文达到60万字、12000条片段或单段10万字的提取上限，当前文本不完整；请按章节拆分补充。')
    if state.drawings:
        warnings.append('DOCX含{}处图片、图形或嵌入对象，图内文字未OCR，当前提取不完整；请结合原件图纸核对。'.format(state.drawings))
    if auxiliary:
        warnings.append('当前提取DOCX正文与表格，未包含页眉、页脚、脚注、尾注或批注附属部件，提取不完整；有关要求请结合原件核对。')
    if state.textboxes:
        warnings.append('DOCX含文本框，已按XML段落读取可用文字；文本框、合并单元格和版面顺序请核对原件。')
    if state.deleted_regions:
        warnings.append('DOCX含修订删除标记；仅提取当前保留文字，修订历史请核对原件。')
    return {'segments': state.segments, 'warnings': warnings, 'partial': bool(state.truncated or state.drawings or auxiliary), 'metadata': {'parser': 'local-docx-stream-v1', 'xmlBytes': bytes_read, 'bodyParagraphs': state.paragraph_count, 'tables': state.table_count, 'tableRows': state.row_count, 'drawings': state.drawings, 'textboxes': state.textboxes, 'extractedSegments': len(state.segments), 'textTruncated': state.truncated}}


if __name__ == '__main__':
    try:
        # Bound a malformed archive independently from the HTTP and Node workers.
        try:
            import resource
            resource.setrlimit(resource.RLIMIT_CPU, (30, 30))
            if sys.platform != 'darwin':
                resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024, 256 * 1024 * 1024))
        except (ImportError, ValueError, OSError):
            pass
        result = extract(sys.argv[1])
        sys.stdout.write(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
    except Exception as failure:
        # No original text or system paths are returned to the UI.
        sys.stderr.write('DOCX extraction failed: {}\n'.format(type(failure).__name__))
        sys.exit(1)
