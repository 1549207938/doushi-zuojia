#!/usr/bin/env python3
"""把 docs/PRD.md 转成排版好的 Word 文档（含流程图、表格、页眉页脚）。"""
import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor

ROOT = Path(__file__).resolve().parent.parent
MD = ROOT / 'docs/PRD.md'
OUT = ROOT / 'docs/都是作家-产品需求文档-v1.0.docx'

SERIF = 'Songti SC'
SANS = 'PingFang SC'
MONO = 'Menlo'

INK = RGBColor(0x2B, 0x29, 0x25)
INK2 = RGBColor(0x57, 0x53, 0x4B)
SAKURA = RGBColor(0xBF, 0x6F, 0x79)
GOLD = RGBColor(0x8F, 0x6A, 0x30)


def set_run_font(run, name=SANS, size=None, bold=None, color=None, italic=None):
    run.font.name = name
    if size:
        run.font.size = Pt(size)
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic
    if color is not None:
        run.font.color.rgb = color
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn('w:rFonts'))
    if rfonts is None:
        rfonts = OxmlElement('w:rFonts')
        rpr.append(rfonts)
    rfonts.set(qn('w:eastAsia'), name)
    rfonts.set(qn('w:ascii'), name)
    rfonts.set(qn('w:hAnsi'), name)


def shade(cell, color):
    tcpr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement('w:shd')
    shd.set(qn('w:val'), 'clear')
    shd.set(qn('w:color'), 'auto')
    shd.set(qn('w:fill'), color)
    tcpr.append(shd)


def cell_margins(table, top=60, bottom=60, left=100, right=100):
    tblpr = table._tbl.tblPr
    mar = OxmlElement('w:tblCellMar')
    for key, val in (('top', top), ('bottom', bottom), ('left', left), ('right', right)):
        el = OxmlElement(f'w:{key}')
        el.set(qn('w:w'), str(val))
        el.set(qn('w:type'), 'dxa')
        mar.append(el)
    tblpr.append(mar)


def add_page_number(paragraph):
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = paragraph.add_run()
    fld_begin = OxmlElement('w:fldChar')
    fld_begin.set(qn('w:fldCharType'), 'begin')
    instr = OxmlElement('w:instrText')
    instr.set(qn('xml:space'), 'preserve')
    instr.text = 'PAGE'
    fld_end = OxmlElement('w:fldChar')
    fld_end.set(qn('w:fldCharType'), 'end')
    run._r.append(fld_begin)
    run._r.append(instr)
    run._r.append(fld_end)
    set_run_font(run, SANS, 9, color=INK2)


def add_hr(paragraph):
    ppr = paragraph._p.get_or_add_pPr()
    pbdr = OxmlElement('w:pBdr')
    bottom = OxmlElement('w:bottom')
    bottom.set(qn('w:val'), 'single')
    bottom.set(qn('w:sz'), '6')
    bottom.set(qn('w:space'), '1')
    bottom.set(qn('w:color'), 'E6DFD1')
    pbdr.append(bottom)
    ppr.append(pbdr)


TOKEN = re.compile(r'(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))')


def add_inline(paragraph, text, base_size=10.5, color=INK):
    for part in TOKEN.split(text):
        if not part:
            continue
        if part.startswith('**') and part.endswith('**'):
            run = paragraph.add_run(part[2:-2])
            set_run_font(run, SANS, base_size, bold=True, color=color)
        elif part.startswith('`') and part.endswith('`'):
            run = paragraph.add_run(part[1:-1])
            set_run_font(run, MONO, base_size - 0.8, color=RGBColor(0x6B, 0x4A, 0x4E))
        elif part.startswith('[') and '](' in part:
            m = re.match(r'\[([^\]]+)\]\(([^)]+)\)', part)
            run = paragraph.add_run(m.group(1))
            set_run_font(run, SANS, base_size, color=RGBColor(0x54, 0x67, 0x7A))
        else:
            run = paragraph.add_run(part)
            set_run_font(run, SANS, base_size, color=color)


def setup_styles(doc):
    normal = doc.styles['Normal']
    normal.font.name = SANS
    normal.font.size = Pt(10.5)
    normal.font.color.rgb = INK
    normal.paragraph_format.line_spacing = 1.55
    normal.paragraph_format.space_after = Pt(6)
    rpr = normal.element.get_or_add_rPr()
    rfonts = rpr.find(qn('w:rFonts'))
    if rfonts is None:
        rfonts = OxmlElement('w:rFonts')
        rpr.append(rfonts)
    rfonts.set(qn('w:eastAsia'), SANS)

    specs = {
        'Heading 1': (19, True, SERIF, SAKURA, 18, 8),
        'Heading 2': (14.5, True, SERIF, INK, 14, 6),
        'Heading 3': (12, True, SERIF, INK2, 10, 4),
        'Heading 4': (11, True, SANS, INK2, 8, 3),
    }
    for name, (size, bold, font, color, before, after) in specs.items():
        st = doc.styles[name]
        st.font.name = font
        st.font.size = Pt(size)
        st.font.bold = bold
        st.font.color.rgb = color
        st.paragraph_format.space_before = Pt(before)
        st.paragraph_format.space_after = Pt(after)
        st.paragraph_format.keep_with_next = True
        rpr = st.element.get_or_add_rPr()
        rfonts = rpr.find(qn('w:rFonts'))
        if rfonts is None:
            rfonts = OxmlElement('w:rFonts')
            rpr.append(rfonts)
        rfonts.set(qn('w:eastAsia'), font)


def build_title_page(doc, meta):
    for _ in range(2):
        doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run('都是作家')
    set_run_font(run, SERIF, 34, bold=True, color=INK)
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run('产品需求文档')
    set_run_font(run, SERIF, 24, bold=True, color=SAKURA)

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run('面向 UI 与技术团队 · v1.0')
    set_run_font(run, SANS, 12, color=INK2)

    doc.add_paragraph()
    doc.add_paragraph()

    table = doc.add_table(rows=0, cols=2)
    table.style = 'Table Grid'
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell_margins(table)
    for key, val in meta:
        row = table.add_row().cells
        row[0].width = Cm(4.2)
        row[1].width = Cm(11.5)
        p0 = row[0].paragraphs[0]
        add_inline(p0, key, 10, INK2)
        p1 = row[1].paragraphs[0]
        add_inline(p1, val, 10, INK)
        shade(row[0], 'F5F1E7')

    doc.add_paragraph()
    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = p.add_run('先搭骨架，再填肉，最后统一修皮。')
    set_run_font(run, SERIF, 12, color=INK2)

    doc.add_page_break()


def parse_row(line):
    return [c.strip() for c in line.strip().strip('|').split('|')]


def add_table(doc, rows):
    if len(rows) < 2:
        return
    header = parse_row(rows[0])
    sep = rows[1].replace('|', '').replace('-', '').replace(':', '').replace(' ', '')
    body = rows[2:] if sep == '' else rows[1:]
    table = doc.add_table(rows=1, cols=len(header))
    table.style = 'Table Grid'
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    cell_margins(table)
    widths = {
        2: [4.4, 11.6],
        3: [4.0, 6.0, 6.0],
        4: [2.6, 4.6, 4.6, 4.2],
        5: [1.7, 2.9, 1.3, 5.4, 4.3],
        6: [1.4, 2.4, 1.2, 4.2, 3.6, 3.2],
    }.get(len(header), [16.2 / len(header)] * len(header))
    for idx, w in enumerate(widths):
        for cell in table.columns[idx].cells:
            cell.width = Cm(w)
    hdr = table.rows[0].cells
    for i, text in enumerate(header):
        hdr[i].text = ''
        p = hdr[i].paragraphs[0]
        add_inline(p, text, 9, INK)
        for run in p.runs:
            run.bold = True
        shade(hdr[i], 'F5F1E7')
    for row_data in body:
        if not row_data.strip('|').strip():
            continue
        row = table.add_row()
        values = parse_row(row_data)
        for i, text in enumerate(values):
            if i >= len(row.cells):
                break
            cell = row.cells[i]
            cell.width = Cm(widths[i])
            cell.text = ''
            p = cell.paragraphs[0]
            add_inline(p, text, 8.8, INK)
    for idx, w in enumerate(widths):
        table.columns[idx].width = Cm(w)
    trpr = table.rows[0]._tr.get_or_add_trPr()
    th = OxmlElement('w:tblHeader')
    th.set(qn('w:val'), 'true')
    trpr.append(th)
    for row in table.rows:
        rp = row._tr.get_or_add_trPr()
        cs = OxmlElement('w:cantSplit')
        rp.append(cs)
    doc.add_paragraph()


def main():
    md = MD.read_text(encoding='utf-8')
    lines = md.split('\n')

    meta = [
        ('产品名称', '都是作家（April Writing Studio）'),
        ('文档版本', 'v1.0'),
        ('日期', '2026-11-24'),
        ('面向读者', 'UI 设计师、前端工程师、后端/AI 工程师、QA、产品负责人'),
        ('配套原型', 'http://127.0.0.1:4173（公网演示见 README）'),
        ('案例作品', '《四月是你的谎言之奇迹》（作者：认西颜）'),
    ]

    doc = Document()
    setup_styles(doc)

    section = doc.sections[0]
    section.page_height = Cm(29.7)
    section.page_width = Cm(21)
    section.top_margin = Cm(2.2)
    section.bottom_margin = Cm(2.2)
    section.left_margin = Cm(2.4)
    section.right_margin = Cm(2.4)

    section.different_first_page_header_footer = True
    header = section.header.paragraphs[0]
    header.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    run = header.add_run('都是作家 · 产品需求文档 v1.0')
    set_run_font(run, SANS, 9, color=INK2)

    footer = section.footer.paragraphs[0]
    add_page_number(footer)

    build_title_page(doc, meta)

    # 简易目录（H1 + H2）
    import re as _re
    toc = []
    for line in lines:
        m = _re.match(r'^(#{2,3})\s+(.+)$', line.strip())
        if m:
            toc.append((len(m.group(1)) - 1, m.group(2).strip()))
    p = doc.add_paragraph()
    run = p.add_run('目录')
    set_run_font(run, SERIF, 20, bold=True, color=INK)
    p.paragraph_format.space_after = Pt(12)
    for level, text in toc:
        para = doc.add_paragraph()
        para.paragraph_format.left_indent = Cm(0.6 * (level - 1))
        para.paragraph_format.space_after = Pt(5)
        run = para.add_run(text)
        set_run_font(run, SANS, 10.5 if level == 1 else 9.5, bold=(level == 1), color=(INK if level == 1 else INK2))
    doc.add_page_break()

    # 跳过原 md 的标题与元信息，从第一个 --- 之后开始
    start = 0
    for idx, line in enumerate(lines):
        if line.strip() == '---':
            start = idx + 1
            break

    i = start
    in_code = False
    code_buf = []
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()

        if stripped.startswith('```'):
            if in_code:
                p = doc.add_paragraph()
                p.paragraph_format.left_indent = Cm(0.3)
                p.paragraph_format.space_before = Pt(2)
                p.paragraph_format.space_after = Pt(8)
                ppr = p._p.get_or_add_pPr()
                shd = OxmlElement('w:shd')
                shd.set(qn('w:val'), 'clear')
                shd.set(qn('w:fill'), 'F5F1E7')
                ppr.append(shd)
                run = p.add_run('\n'.join(code_buf))
                set_run_font(run, MONO, 8.5, color=INK2)
                code_buf = []
                in_code = False
            else:
                in_code = True
            i += 1
            continue
        if in_code:
            code_buf.append(line)
            i += 1
            continue

        if stripped.startswith('|'):
            rows = []
            while i < len(lines) and lines[i].strip().startswith('|'):
                rows.append(lines[i].strip())
                i += 1
            add_table(doc, rows)
            continue

        if stripped.startswith('!['):
            m = re.match(r'!\[([^\]]*)\]\(([^)]+)\)', stripped)
            if m:
                img = (MD.parent / m.group(2)).resolve()
                if img.exists():
                    p = doc.add_paragraph()
                    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    p.add_run().add_picture(str(img), width=Cm(15.5))
                    cap = doc.add_paragraph()
                    cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
                    run = cap.add_run(m.group(1))
                    set_run_font(run, SANS, 9, color=INK2, italic=True)
            i += 1
            continue

        if stripped.startswith('#'):
            level = len(stripped) - len(stripped.lstrip('#'))
            text = stripped[level:].strip()
            if level == 1:
                doc.add_page_break()
                level = 1
            h = doc.add_heading('', level=min(level, 4))
            run = h.add_run(text)
            size = {1: 19, 2: 14.5, 3: 12, 4: 11}[min(level, 4)]
            color = SAKURA if level == 1 else (INK if level == 2 else INK2)
            set_run_font(run, SERIF, size, bold=True, color=color)
            i += 1
            continue

        if stripped == '---':
            p = doc.add_paragraph()
            add_hr(p)
            i += 1
            continue

        if stripped.startswith('> '):
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.5)
            add_inline(p, stripped[2:], 10, INK2)
            for run in p.runs:
                run.italic = True
            i += 1
            continue

        if re.match(r'^[-*] ', stripped):
            p = doc.add_paragraph(style='List Bullet')
            add_inline(p, stripped[2:], 10.5, INK)
            i += 1
            continue

        m_num = re.match(r'^(\d+)\. ', stripped)
        if m_num:
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.8)
            p.paragraph_format.first_line_indent = Cm(-0.55)
            run = p.add_run(m_num.group(1) + '. ')
            set_run_font(run, SANS, 10.5, color=INK)
            add_inline(p, stripped[len(m_num.group(0)):], 10.5, INK)
            i += 1
            continue

        if not stripped:
            i += 1
            continue

        p = doc.add_paragraph()
        add_inline(p, stripped, 10.5, INK)
        i += 1

    doc.save(OUT)
    print('saved', OUT)


if __name__ == '__main__':
    main()
