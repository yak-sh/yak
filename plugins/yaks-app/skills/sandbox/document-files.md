## Document files

`sandbox_write` with `attachment` and a path copies an attachment's original
bytes into the sandbox. For a file in an app's uploads, add `app` and pass the
upload's `blob` or `attachment` id. Run a script with `sandbox_shell` to read or
change the file:

| File                                   | Installed tools                                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| PDF                                    | pypdf for pages, merging and writing; pdfplumber for text and tables; pdftotext for text; pdftoppm for rendering pages |
| Word (.docx)                           | python-docx for reading, editing and writing documents                                                                 |
| Excel (.xlsx)                          | openpyxl for reading, editing and writing workbooks; pandas for tabular data                                           |
| PowerPoint (.pptx)                     | python-pptx for reading, editing and writing presentations                                                             |
| CSV                                    | Python's csv module and pandas                                                                                         |
| Images                                 | Pillow for reading, resizing, compositing and writing images                                                           |
| Markdown, HTML and document conversion | pandoc, including DOCX input and output                                                                                |
| Office rendering and conversion        | LibreOffice Writer, Calc and Impress with --headless, including PDF output                                             |

For example, after copying a PDF to `/workspace/input.pdf` and a workbook to
`/workspace/input.xlsx`, this Python script reads both and writes a DOCX:

```python
from pypdf import PdfReader
from openpyxl import load_workbook
from docx import Document

document = Document()
for page in PdfReader('/workspace/input.pdf').pages:
    document.add_paragraph(page.extract_text() or '')
workbook = load_workbook('/workspace/input.xlsx', read_only=True, data_only=True)
for row in workbook.active.iter_rows(values_only=True):
    document.add_paragraph(' | '.join('' if value is None else str(value) for value in row))
workbook.close()
document.save('/workspace/output.docx')
```

PDF text extraction needs a text layer; scanned pages need OCR. openpyxl reads
cached formula results with `data_only=True`; it does not calculate formulas.
`sandbox_read` returns text, so inspect binary output through a command or keep
it in an app with `sandbox_ship`.

To render an office file as PDF, use
`libreoffice --headless --convert-to pdf --outdir /workspace/rendered /workspace/output.docx`.
Fonts and layout can differ from the application that created the original.
