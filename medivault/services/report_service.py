import io
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas


def build_health_card_pdf(patient: dict, token_id: str) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=landscape((148 * mm, 95 * mm)))

    c.setFillColor(colors.HexColor("#0A2540"))
    c.rect(0, 73 * mm, 148 * mm, 22 * mm, fill=1, stroke=0)
    c.setFillColor(colors.HexColor("#0D9488"))
    c.rect(0, 71.5 * mm, 148 * mm, 1.5 * mm, fill=1, stroke=0)

    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 14)
    c.drawString(10 * mm, 84 * mm, "MediVault")
    c.setFont("Helvetica", 8)
    c.drawString(10 * mm, 77 * mm, "SMART HEALTH QR CARD  ·  VERIFIED PATIENT CREDENTIAL")

    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Bold", 13)
    c.drawString(10 * mm, 60 * mm, patient.get("full_name", "Patient"))
    c.setFillColor(colors.HexColor("#0B5ED7"))
    c.setFont("Courier-Bold", 10)
    c.drawString(10 * mm, 53 * mm, f"ID: {patient.get('patient_uid', '')}")

    c.setFillColor(colors.HexColor("#334155"))
    c.setFont("Helvetica", 9)
    c.drawString(10 * mm, 44 * mm, f"Blood Group: {patient.get('blood_group', 'O+')}   DOB: {patient.get('dob', '')}")
    c.drawString(10 * mm, 36 * mm, f"Emergency: {patient.get('emergency_contact_name', '')} ({patient.get('emergency_contact_phone', '')})")
    c.drawString(10 * mm, 28 * mm, f"Allergies: {patient.get('allergies', 'None recorded')[:56]}")
    c.setFont("Courier", 7)
    c.drawString(10 * mm, 14 * mm, f"Signed Token Ref: {token_id}")
    c.save()
    return buf.getvalue()


def build_prescription_pdf(rx: dict) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=A4)
    w, h = A4

    c.setFillColor(colors.HexColor("#0B5ED7"))
    c.rect(0, h - 26 * mm, w, 26 * mm, fill=1, stroke=0)
    c.setFillColor(colors.white)
    c.setFont("Helvetica-Bold", 16)
    c.drawString(16 * mm, h - 14 * mm, "MediVault Digital Prescription")
    c.setFont("Helvetica", 9)
    c.drawString(16 * mm, h - 21 * mm, f"Reference #RX-{rx.get('id')} · Issued {rx.get('created_at', '')}")

    y = h - 38 * mm
    c.setFillColor(colors.HexColor("#0F172A"))
    c.setFont("Helvetica-Bold", 11)
    c.drawString(16 * mm, y, f"Patient: {rx.get('patient_name')} ({rx.get('patient_uid')})")
    y -= 7 * mm
    c.drawString(16 * mm, y, f"Physician: {rx.get('doctor_name')}")
    y -= 9 * mm
    c.setFont("Helvetica", 10)
    c.drawString(16 * mm, y, f"Diagnosis: {rx.get('diagnosis')}")
    y -= 10 * mm
    c.setFont("Helvetica-Bold", 11)
    c.drawString(16 * mm, y, "Medications:")
    y -= 7 * mm
    c.setFont("Helvetica", 10)
    for idx, med in enumerate(rx.get("medications", []), start=1):
        c.drawString(18 * mm, y, f"{idx}. {med['name']} ({med['dosage']}) - {med.get('frequency', '')} for {med['duration']}")
        y -= 6 * mm
    c.save()
    return buf.getvalue()
