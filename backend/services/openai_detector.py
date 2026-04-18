"""
AI Diagram Detector — Powered by OpenAI GPT-4o Vision API
"""

import base64
import json
import os
import re
import traceback

from openai import OpenAI
from PIL import Image
from dotenv import load_dotenv

load_dotenv()

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY")

# Initialise client once at import time
_openai_client = None
if OPENAI_API_KEY:
    _openai_client = OpenAI(api_key=OPENAI_API_KEY)
    print("✅ OpenAI client ready (GPT-4o Vision)")
else:
    print("⚠️  OPENAI_API_KEY not set in .env")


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
Please structure your response as a valid JSON array matching this format (you can include markdown formatting if needed, but the core must be JSON):
[
  {{"q_no": 1, "has_image": false, "bbox": null}},
  {{"q_no": 2, "has_image": true,  "bbox": [x, y, w, h]}}
]
"""


def detect_questions_and_diagrams_openai(image_path: str):
    """
    Entry point for OpenAI-based detection.

    Returns a tuple (questions, usage_dict) where usage_dict has:
        {model, prompt_tokens, completion_tokens, total_tokens}
    If the call didn't happen (no client) usage is None. If the call did
    happen, usage is always returned even when parsing the response fails —
    because we were billed either way.
    """
    if _openai_client is None:
        return [], None

    try:
        pil_img = Image.open(image_path)
        img_w, img_h = pil_img.size

        # Encode image to base64
        with open(image_path, "rb") as f:
            image_data = base64.b64encode(f.read()).decode("utf-8")

        # Determine mime type
        ext = os.path.splitext(image_path)[1].lower()
        mime = "image/jpeg" if ext in ['.jpg', '.jpeg'] else "image/png"

        prompt = DETECTION_PROMPT.format(img_w=img_w, img_h=img_h)

        print("🤖 Calling OpenAI GPT-5.4 Vision via Chat Completions…")
        response = _openai_client.chat.completions.create(
            model="gpt-5.4",
            messages=[
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": prompt},
                        {
                            "type": "image_url",
                            "image_url": {
                                "url": f"data:{mime};base64,{image_data}",
                                "detail": "high"
                            },
                        },
                    ],
                }
            ],
            max_completion_tokens=4096,
            temperature=0.1,
        )

        usage = _extract_usage(response)

        raw = response.choices[0].message.content.strip()
        print(f"📝 OpenAI response: {raw[:200]}...  (tokens: {usage['total_tokens']})")

        result = _parse_json(raw, img_w, img_h)
        return result, usage

    except Exception:
        print("❌ OpenAI error:")
        traceback.print_exc()
        return [], None


def _extract_usage(response) -> dict:
    """Pull token counts off an OpenAI chat completion response."""
    usage_obj = getattr(response, "usage", None)
    model = getattr(response, "model", "") or ""
    if usage_obj is None:
        return {"model": model, "prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}
    return {
        "model":             model,
        "prompt_tokens":     int(getattr(usage_obj, "prompt_tokens",     0) or 0),
        "completion_tokens": int(getattr(usage_obj, "completion_tokens", 0) or 0),
        "total_tokens":      int(getattr(usage_obj, "total_tokens",      0) or 0),
    }


def _parse_json(raw: str, img_w: int, img_h: int) -> list:
    """Generic JSON array parser."""
    text = raw.strip()

    # Find the first '[' and last ']'
    start = text.find('[')
    end = text.rfind(']')
    
    if start == -1 or end == -1:
        print("⚠️ No valid JSON array found in response")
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

        # Handle questions that might not be integers
        try:
            q_int = int(q_no)
        except:
            q_int = 0 # or skip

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