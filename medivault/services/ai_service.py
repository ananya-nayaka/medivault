import json
import os
from google import genai
from google.genai import types


def _get_client():
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY is not configured in .env.")
    return genai.Client(api_key=api_key)


def analyze_report_text(title: str, category: str, raw_text: str) -> dict:
    client = _get_client()
    prompt = (
        f"Analyze the medical report '{title}' ({category}). Extract report_type, plain-language summary, "
        f"parameters list (name, value, unit, reference, status), and abnormal_flags.\n\nText:\n{raw_text}"
    )
    resp = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    return json.loads(resp.text or "{}")


def generate_health_summary(bundle: dict) -> dict:
    client = _get_client()
    resp = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=(
            "Create a structured doctor-friendly summary strictly from this authorized patient JSON bundle. "
            "Include overview, keyDiagnoses, allergyAlerts, activeMedications, recentFindings, upcomingFollowUps.\n\n"
            + json.dumps(bundle)
        ),
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    data = json.loads(resp.text or "{}")
    data["disclaimer"] = "Informational clinical synthesis only. Always verify against primary records."
    return data


def check_drug_interactions(medications: list[str], allergies: str) -> dict:
    allergy_lower = (allergies or "").lower()
    allergy_conflicts = []
    if "penicillin" in allergy_lower:
        for med in medications:
            if any(b in med.lower() for b in ("penicillin", "amoxicillin", "ampicillin")):
                allergy_conflicts.append({
                    "allergy": "Penicillin Allergy",
                    "medication": med,
                    "severity": "Critical / Contraindicated",
                    "explanation": f"{med} belongs to the beta-lactam class and conflicts with documented penicillin allergy.",
                })

    client = _get_client()
    resp = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=(
            f"Evaluate medications {medications} against allergies '{allergies}'. "
            "Return JSON with clinicalSummary and drugInteractions ([{pair, severity, explanation}]). "
            "Do not invent speculative interactions."
        ),
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    ai_data = json.loads(resp.text or "{}")
    return {
        "allergyConflicts": allergy_conflicts,
        "drugInteractions": ai_data.get("drugInteractions", []),
        "clinicalSummary": ai_data.get("clinicalSummary", "Compatibility check completed."),
        "disclaimer": "Decision-support reference only. Not a verified clinical decision.",
    }


def ask_assistant(question: str, role: str, authorized_context: dict) -> dict:
    client = _get_client()
    resp = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=(
            f"Role: {role}\nQuestion: {question}\n"
            f"Answer strictly from this authorized medical context:\n{json.dumps(authorized_context)}"
        ),
    )
    return {
        "answer": resp.text or "Unable to answer from authorized records.",
        "disclaimer": "Informational only — MediVault AI does not replace professional medical advice or diagnosis.",
    }
