import os
from pathlib import Path
import fitz  # PyMuPDF
from PIL import Image
import pytesseract


def extract_text_from_file(file_path: Path, mime_type: str, tesseract_cmd: str = "") -> str:
    if not file_path.exists():
        return ""
    if mime_type == "application/pdf" or file_path.suffix.lower() == ".pdf":
        parts = []
        with fitz.open(str(file_path)) as doc:
            for page in doc:
                parts.append(page.get_text("text"))
        return "\n".join(parts).strip()

    if mime_type.startswith("image/") or file_path.suffix.lower() in {".jpg", ".jpeg", ".png"}:
        if tesseract_cmd and os.path.exists(tesseract_cmd):
            pytesseract.pytesseract.tesseract_cmd = tesseract_cmd
        try:
            with Image.open(file_path) as img:
                return pytesseract.image_to_string(img).strip()
        except Exception as exc:
            return f"[OCR unavailable: {exc}]"

    try:
        return file_path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return ""
