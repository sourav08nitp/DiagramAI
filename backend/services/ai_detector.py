"""
AI Diagram Detector — Powered by Google Gemini
"""

import os
import json
import re
import traceback
import google.generativeai as genai
from PIL import Image
from dotenv import load_dotenv

load_dotenv()

# Configure the Gemini API
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
if GEMINI_API_KEY:
    genai.configure(api_key=GEMINI_API_KEY)
else:
    print("⚠️  GEMINI_API_KEY not set in .env")


DETECTION_PROMPT = """\
You are an expert OCR and layout-analysis system for scanned examination papers.

The attached image is a question paper. Its pixel dimensions are {img_w} px wide × {img_h} px tall.

=============================
TASK: DETECT DIAGRAMS
=============================
1. Identify every question by its number (1, 2, 3 … or Q1, Q2 …).
2. For each question, detect if there is an associated GRAPHICAL ELEMENT (diagram, figure, graph, illustration, or shape).
3. Provide a TIGHT bounding box around only the visual/graphical pixels of that element.

⚠️  CORE RULES:
  1. The bbox MUST correspond to the ACTUAL POSITION of the diagram/drawing in the image.
  2. The bbox must NOT include question text, numbers, or option labels unless they are integral parts of the drawing.
  3. Do NOT simply box the question label area; you must find the graphic itself wherever it is located in the original image.
  4. If a question has no diagram or graphic, set has_image=false and bbox=null.
  5. If a question has a diagram, set has_image=true and provide the bbox.

=============================
BOUNDING BOX FORMAT
=============================
[x, y, width, height]  — integers, pixel coords relative to the full image
  x      = left  edge  (0 … {img_w})
  y      = top   edge  (0 … {img_h})
  width  = box width   (x + width  ≤ {img_w})
  height = box height  (y + height ≤ {img_h})

=============================
OUTPUT FORMAT
=============================
Return ONLY a raw JSON array — no markdown, no explanation:
[
  {{"q_no": 1, "has_image": false, "bbox": null}},
  {{"q_no": 2, "has_image": true,  "bbox": [x, y, w, h]}}
]

RESPOND WITH ONLY THE JSON ARRAY. NOTHING ELSE.\
"""


def detect_questions_and_diagrams(image_path: str) -> list:
    """
    Entry point for Gemini-based detection.
    Returns: list of dicts { q_no, has_image, bbox, y_start }
    """
    if not GEMINI_API_KEY:
        return []

    try:
        pil_img = Image.open(image_path)
        img_w, img_h = pil_img.size

        # Use Gemini 2.0 Flash
        model = genai.GenerativeModel("gemini-2.0-flash")
        
        prompt = DETECTION_PROMPT.format(img_w=img_w, img_h=img_h)

        print(f"🤖 Calling Gemini 2.0 Flash … ({img_w}x{img_h})")
        response = model.generate_content([prompt, pil_img])
        
        raw_text = response.text.strip()
        print(f"📝 Gemini responded: {raw_text[:200]}...")

        result = _parse_json(raw_text, img_w, img_h)
        return result

    except Exception:
        print("❌ Gemini API error:")
        traceback.print_exc()
        return []


def _parse_json(raw: str, img_w: int, img_h: int) -> list:
    """Generic JSON array parser."""
    text = raw.strip()

    # Find context
    start = text.find('[')
    end = text.rfind(']')
    
    if start == -1 or end == -1:
        print("⚠️ No valid JSON array found")
        return []
    
    json_str = text[start : end+1]

    try:
        data = json.loads(json_str)
    except Exception as e:
        print(f"⚠️ JSON parse error: {e}")
        return []

    if not isinstance(data, list):
        return []

    out = []
    for item in data:
        if not isinstance(item, dict):
            continue
            
        q_no = item.get("q_no")
        has_img = item.get("has_image", False)
        bbox = item.get("bbox")

        if q_no is None:
            continue

        # Convert q_no to int safely
        try:
            q_int = int(q_no)
        except:
            q_int = 0

        # BBox validation
        valid_bbox = None
        if has_img and isinstance(bbox, list) and len(bbox) == 4:
            try:
                vx, vy, vw, vh = [int(v) for v in bbox]
                vx = max(0, min(vx, img_w - 1))
                vy = max(0, min(vy, img_h - 1))
                vw = max(10, min(vw, img_w - vx))
                vh = max(10, min(vh, img_h - vy))
                valid_bbox = [vx, vy, vw, vh]
            except:
                pass

        out.append({
            "q_no": q_int,
            "has_image": bool(valid_bbox),
            "bbox": valid_bbox,
            "y_start": valid_bbox[1] if valid_bbox else 0
        })

    out.sort(key=lambda x: x["q_no"])
    return out
