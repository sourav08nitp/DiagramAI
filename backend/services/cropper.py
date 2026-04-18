"""
Diagram Cropper Service
Crops bounding box regions from question paper images using PIL.
Integrates the logic from crop_diagrams.py into the web app.
"""

from PIL import Image
import os


def crop_and_save(image_path: str, questions: list, output_dir: str) -> list:
    """
    Crop diagram bboxes from image_path and save to output_dir.

    Args:
        image_path: Path to the source image
        questions:  List of dicts with keys: q_no, bbox ([x, y, w, h])
        output_dir: Directory to save cropped images

    Returns:
        List of dicts with q_no and filename of saved crop
    """
    img = Image.open(image_path)
    img_w, img_h = img.size

    os.makedirs(output_dir, exist_ok=True)
    saved = []

    for q in questions:
        q_no = q.get("q_no")
        bbox = q.get("bbox")

        if not bbox or len(bbox) < 4:
            continue

        x, y, w, h = bbox

        # Clamp to image bounds
        x1 = max(0, int(x))
        y1 = max(0, int(y))
        x2 = min(img_w, int(x + w))
        y2 = min(img_h, int(y + h))

        if x2 <= x1 or y2 <= y1:
            print(f"⚠️  Q{q_no}: Invalid bbox after clamping, skipping")
            continue

        # Add small padding (2% of image dimension, capped)
        pad_x = min(int(img_w * 0.01), 10)
        pad_y = min(int(img_h * 0.01), 10)
        x1p = max(0, x1 - pad_x)
        y1p = max(0, y1 - pad_y)
        x2p = min(img_w, x2 + pad_x)
        y2p = min(img_h, y2 + pad_y)

        cropped = img.crop((x1p, y1p, x2p, y2p))

        filename = f"Q{q_no}_diagram.png"
        out_path = os.path.join(output_dir, filename)
        cropped.save(out_path, format="PNG")

        print(f"✅ Cropped Q{q_no} → {out_path}")
        saved.append({"q_no": q_no, "filename": filename, "path": out_path})

    return saved
