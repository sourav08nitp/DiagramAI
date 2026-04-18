import sys
try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

from dotenv import load_dotenv
load_dotenv()

from fastapi import (
    FastAPI, UploadFile, File, HTTPException, Response, Cookie, Depends, Request,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from pydantic import BaseModel
from typing import List, Optional
import uvicorn, uuid, os, shutil, zipfile, time

from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.util import get_remote_address
from slowapi.errors import RateLimitExceeded

from services.ai_detector import detect_questions_and_diagrams
from services.openai_detector import detect_questions_and_diagrams_openai
from services.storage import (
    save_annotation, get_annotation, list_annotations,
    delete_annotation, list_user_image_ids, delete_all_for_user,
)
from services.cropper import crop_and_save
from services.auth import (
    create_user, get_user_by_email, verify_password,
    create_session, get_user_by_session, invalidate_session,
    is_valid_email, is_valid_password,
)
from services.usage import (
    check_and_reserve_quota, record_upload, get_usage_summary, DAILY_UPLOAD_LIMIT,
)
from services.token_budget import (
    get_system_usage, reserve_tokens, settle_reservation, release_reservation,
    get_admin_stats,
)
from services.admin_auth import (
    verify_admin_password, create_admin_session, is_valid_admin_session,
    invalidate_admin_session, is_admin_enabled,
)


SESSION_COOKIE       = "dai_session"
ADMIN_SESSION_COOKIE = "dai_admin"
COOKIE_MAX_AGE       = 60 * 60 * 24 * 7  # 7 days
COOKIE_SECURE        = os.environ.get("COOKIE_SECURE", "false").lower() == "true"

UPLOAD_DIR = "uploads"
CROPS_DIR  = "crops"
os.makedirs(UPLOAD_DIR, exist_ok=True)
os.makedirs(CROPS_DIR,  exist_ok=True)
os.makedirs("data", exist_ok=True)


# ── App setup ────────────────────────────────────────────────────────────────

limiter = Limiter(key_func=get_remote_address, default_limits=[])
app = FastAPI(title="Question Paper Diagram Detector API", version="3.0.0")
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.mount("/uploads", StaticFiles(directory=UPLOAD_DIR), name="uploads")
app.mount("/crops",   StaticFiles(directory=CROPS_DIR),  name="crops")


# ── Models ───────────────────────────────────────────────────────────────────

class QuestionAnnotation(BaseModel):
    q_no: int
    has_image: bool
    bbox: Optional[List[int]] = None

class SaveRequest(BaseModel):
    image_id: str
    questions: List[QuestionAnnotation]

class BatchPageItem(BaseModel):
    image_id: str
    questions: List[QuestionAnnotation]

class BatchCropRequest(BaseModel):
    pages: List[BatchPageItem]

class RegisterRequest(BaseModel):
    email: str
    password: str

class LoginRequest(BaseModel):
    email: str
    password: str

class AdminLoginRequest(BaseModel):
    password: str


# ── Auth dependency ──────────────────────────────────────────────────────────

def get_current_user(dai_session: Optional[str] = Cookie(None)) -> dict:
    user = get_user_by_session(dai_session)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated")
    return user


def require_admin(dai_admin: Optional[str] = Cookie(None)) -> str:
    if not is_valid_admin_session(dai_admin):
        raise HTTPException(status_code=401, detail="Admin not authenticated")
    return dai_admin


# ── Per-user file paths ──────────────────────────────────────────────────────

def user_upload_dir(user_id: int) -> str:
    path = os.path.join(UPLOAD_DIR, str(user_id))
    os.makedirs(path, exist_ok=True)
    return path

def user_crop_dir(user_id: int, image_id: str) -> str:
    path = os.path.join(CROPS_DIR, str(user_id), image_id)
    os.makedirs(path, exist_ok=True)
    return path

def user_crop_root(user_id: int) -> str:
    path = os.path.join(CROPS_DIR, str(user_id))
    os.makedirs(path, exist_ok=True)
    return path

def upload_url(user_id: int, filename: str) -> str:
    return f"http://localhost:8000/uploads/{user_id}/{filename}"

def crop_url(user_id: int, image_id: str, filename: str) -> str:
    return f"http://localhost:8000/crops/{user_id}/{image_id}/{filename}"


# ── Auth routes ──────────────────────────────────────────────────────────────

@app.post("/api/auth/register")
@limiter.limit("5/minute")
async def auth_register(request: Request, req: RegisterRequest):
    if not is_valid_email(req.email):
        raise HTTPException(400, "Invalid email address")
    if not is_valid_password(req.password):
        raise HTTPException(400, "Password must be at least 8 characters")
    try:
        user = create_user(req.email, req.password)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"ok": True, "email": user["email"]}


@app.post("/api/auth/login")
@limiter.limit("5/minute")
async def auth_login(request: Request, req: LoginRequest, response: Response):
    user = get_user_by_email(req.email)
    if not user or not verify_password(req.password, user["password_hash"]):
        raise HTTPException(401, "Invalid email or password")
    token = create_session(user["id"])
    response.set_cookie(
        key=SESSION_COOKIE,
        value=token,
        httponly=True,
        samesite="lax",
        secure=COOKIE_SECURE,
        max_age=COOKIE_MAX_AGE,
        path="/",
    )
    return {"ok": True, "email": user["email"]}


@app.post("/api/auth/logout")
async def auth_logout(response: Response, dai_session: Optional[str] = Cookie(None)):
    if dai_session:
        invalidate_session(dai_session)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/auth/me")
async def auth_me(dai_session: Optional[str] = Cookie(None)):
    user = get_user_by_session(dai_session)
    if not user:
        return {"authenticated": False}
    return {
        "authenticated": True,
        "email":         user["email"],
        "usage":         get_usage_summary(user["id"]),
        "system_usage":  get_system_usage(),
    }


@app.get("/api/usage")
async def api_usage(user: dict = Depends(get_current_user)):
    return get_usage_summary(user["id"])


@app.get("/api/system-usage")
async def api_system_usage(user: dict = Depends(get_current_user)):
    return get_system_usage()


# ── Admin routes ─────────────────────────────────────────────────────────────

@app.post("/api/admin/login")
@limiter.limit("5/minute")
async def admin_login(request: Request, req: AdminLoginRequest, response: Response):
    if not is_admin_enabled():
        raise HTTPException(500, "Admin dashboard disabled — set ADMIN_PASSWORD in backend/.env")
    if not verify_admin_password(req.password):
        raise HTTPException(401, "Invalid admin password")
    token = create_admin_session()
    response.set_cookie(
        key=ADMIN_SESSION_COOKIE,
        value=token,
        httponly=True,
        samesite="lax",
        secure=COOKIE_SECURE,
        max_age=COOKIE_MAX_AGE,
        path="/",
    )
    return {"ok": True}


@app.post("/api/admin/logout")
async def admin_logout(response: Response, dai_admin: Optional[str] = Cookie(None)):
    if dai_admin:
        invalidate_admin_session(dai_admin)
    response.delete_cookie(ADMIN_SESSION_COOKIE, path="/")
    return {"ok": True}


@app.get("/api/admin/me")
async def admin_me(dai_admin: Optional[str] = Cookie(None)):
    return {
        "authenticated":        is_valid_admin_session(dai_admin),
        "password_configured":  is_admin_enabled(),
    }


@app.get("/api/admin/stats")
async def admin_stats(_admin: str = Depends(require_admin)):
    return get_admin_stats()


# ── Root ─────────────────────────────────────────────────────────────────────

@app.get("/")
async def root():
    return {"status": "ok", "service": "Question Paper Detector v3 (multi-user)"}


# ── Upload ───────────────────────────────────────────────────────────────────

@app.post("/api/upload")
@limiter.limit("20/minute;200/hour")
async def upload_image(
    request: Request,
    file: UploadFile = File(...),
    provider: str = "gemini",
    user: dict = Depends(get_current_user),
):
    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(400, "File must be an image (jpg/png/etc.)")

    user_id = user["id"]

    allowed, summary = check_and_reserve_quota(user_id)
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail=(
                f"Daily upload limit reached ({summary['used']}/{summary['limit']}). "
                f"Resets at UTC midnight."
            ),
        )

    image_id = str(uuid.uuid4())
    ext      = os.path.splitext(file.filename or "img.jpg")[1] or ".jpg"
    filename = f"{image_id}{ext}"
    filepath = os.path.join(user_upload_dir(user_id), filename)

    with open(filepath, "wb") as f:
        shutil.copyfileobj(file.file, f)

    # AI detection — choose provider
    questions = []
    provider = (provider or "").lower().strip()

    if provider == "openai":
        # Reserve a token estimate BEFORE calling OpenAI. If the system-wide
        # daily token budget is exhausted, reject with 503 and delete the
        # uploaded file so we don't keep orphans.
        reservation_id = reserve_tokens(user_id=user_id, endpoint="upload-openai-vision")
        if reservation_id is None:
            try: os.remove(filepath)
            except OSError: pass
            sys_usage = get_system_usage()
            raise HTTPException(
                status_code=503,
                detail=(
                    f"Daily AI budget reached ({sys_usage['used']:,}/{sys_usage['limit']:,} tokens). "
                    f"New uploads resume at UTC midnight."
                ),
            )

        try:
            print(f"🔀 [user {user_id}] OpenAI GPT-4o Vision (reservation {reservation_id})")
            questions, usage = detect_questions_and_diagrams_openai(filepath)
            if usage is not None:
                settle_reservation(
                    reservation_id,
                    usage.get("model", ""),
                    usage.get("prompt_tokens", 0),
                    usage.get("completion_tokens", 0),
                    usage.get("total_tokens", 0),
                )
            else:
                # OpenAI call didn't happen — release the reservation
                release_reservation(reservation_id)
        except Exception as e:
            print(f"⚠️  AI detection failed (openai): {e}")
            release_reservation(reservation_id)
            questions = []
    else:
        provider = "gemini"
        try:
            print(f"🔀 [user {user_id}] Google Gemini Vision")
            questions = detect_questions_and_diagrams(filepath)
        except Exception as e:
            print(f"⚠️  AI detection failed (gemini): {e}")
            questions = []

    data = {
        "filename":           filename,
        "original_name":      file.filename,
        "questions":          questions,
        "provider":           provider,
        "manually_corrected": False,
    }
    save_annotation(image_id, user_id, data)
    record_upload(user_id)

    return {
        "image_id":       image_id,
        "image_url":      upload_url(user_id, filename),
        "questions":      questions,
        "provider":       provider,
        "original_name":  file.filename,
        "usage":          get_usage_summary(user_id),
        "system_usage":   get_system_usage(),
    }


# ── Results / save / list ────────────────────────────────────────────────────

@app.get("/api/results/{image_id}")
async def get_results(image_id: str, user: dict = Depends(get_current_user)):
    ann = get_annotation(image_id, user["id"])
    if not ann:
        raise HTTPException(404, "Not found")
    ann["image_url"] = upload_url(user["id"], ann["filename"])
    return ann


@app.post("/api/save")
async def save_corrections(req: SaveRequest, user: dict = Depends(get_current_user)):
    ann = get_annotation(req.image_id, user["id"])
    if not ann:
        raise HTTPException(404, "Image not found")
    ann["questions"]          = [q.model_dump() for q in req.questions]
    ann["manually_corrected"] = True
    save_annotation(req.image_id, user["id"], ann)
    return {"message": "Saved successfully", "image_id": req.image_id}


@app.get("/api/list")
async def list_all(user: dict = Depends(get_current_user)):
    items = list_annotations(user["id"])
    for item in items:
        ann = get_annotation(item["image_id"], user["id"])
        if ann:
            item["image_url"]          = upload_url(user["id"], ann["filename"])
            item["manually_corrected"] = ann.get("manually_corrected", False)
            item["diagram_count"]      = sum(1 for q in ann.get("questions", []) if q.get("has_image"))
    return items


# ── Cropping ─────────────────────────────────────────────────────────────────

@app.post("/api/crop/{image_id}")
async def crop_diagrams(image_id: str, user: dict = Depends(get_current_user)):
    user_id = user["id"]
    ann = get_annotation(image_id, user_id)
    if not ann:
        raise HTTPException(404, "Image not found")

    filepath = os.path.join(user_upload_dir(user_id), ann["filename"])
    if not os.path.exists(filepath):
        raise HTTPException(404, "Image file not found on disk")

    questions_with_bbox = [q for q in ann.get("questions", []) if q.get("has_image") and q.get("bbox")]
    if not questions_with_bbox:
        raise HTTPException(400, "No diagram bounding boxes to crop")

    crop_dir = user_crop_dir(user_id, image_id)

    # Clear stale pngs + zip
    for stale in os.listdir(crop_dir):
        if stale.lower().endswith(".png"):
            try:
                os.remove(os.path.join(crop_dir, stale))
            except OSError:
                pass
    stale_zip = os.path.join(user_crop_root(user_id), f"{image_id}_crops.zip")
    if os.path.exists(stale_zip):
        try:
            os.remove(stale_zip)
        except OSError:
            pass

    cropped_files = crop_and_save(filepath, questions_with_bbox, crop_dir)

    cache_bust = int(time.time() * 1000)
    return {
        "image_id": image_id,
        "crops": [
            {
                "q_no":     c["q_no"],
                "filename": c["filename"],
                "url":      f"{crop_url(user_id, image_id, c['filename'])}?v={cache_bust}",
            }
            for c in cropped_files
        ],
    }


def _safe_folder_name(name: str) -> str:
    if not name:
        return "paper"
    out = []
    for ch in name:
        if ch.isalnum() or ch in ("-", "_", ".", " "):
            out.append(ch)
        else:
            out.append("_")
    cleaned = "".join(out).strip().replace(" ", "_")
    return cleaned[:60] or "paper"


@app.post("/api/crop/batch/download")
async def download_crops_batch(req: BatchCropRequest, user: dict = Depends(get_current_user)):
    """
    Accepts a list of {image_id, questions}, saves each page's annotations,
    re-crops every page, and returns ONE zip with per-page subfolders.
    """
    user_id = user["id"]
    if not req.pages:
        raise HTTPException(400, "No pages provided")

    # Verify ownership + collect annotations up front so we fail fast
    page_anns = []
    for p in req.pages:
        ann = get_annotation(p.image_id, user_id)
        if not ann:
            raise HTTPException(404, f"Image {p.image_id} not found")
        page_anns.append((p, ann))

    all_entries: list[tuple[int, str, str, str]] = []  # (page_idx, arc_folder, filename, path_on_disk)

    for page_idx, (p, ann) in enumerate(page_anns):
        # Save current questions from the frontend
        ann["questions"]          = [q.model_dump() for q in p.questions]
        ann["manually_corrected"] = True
        save_annotation(p.image_id, user_id, ann)

        filepath = os.path.join(user_upload_dir(user_id), ann["filename"])
        if not os.path.exists(filepath):
            continue

        questions_with_bbox = [q for q in ann["questions"] if q.get("has_image") and q.get("bbox")]
        if not questions_with_bbox:
            continue

        crop_dir = user_crop_dir(user_id, p.image_id)

        # Clear stale pngs for this page
        for stale in os.listdir(crop_dir):
            if stale.lower().endswith(".png"):
                try:
                    os.remove(os.path.join(crop_dir, stale))
                except OSError:
                    pass

        cropped = crop_and_save(filepath, questions_with_bbox, crop_dir)

        folder = f"page_{page_idx+1:02d}_{_safe_folder_name(ann.get('original_name') or '')}"
        for c in cropped:
            all_entries.append((page_idx, folder, c["filename"], c["path"]))

    if not all_entries:
        raise HTTPException(400, "No diagram bounding boxes to crop across any page")

    batch_id = uuid.uuid4().hex[:10]
    zip_path = os.path.join(user_crop_root(user_id), f"batch_{batch_id}.zip")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for _idx, folder, fname, path in all_entries:
            zf.write(path, f"{folder}/{fname}")

    total_crops = len(all_entries)
    total_pages = len(page_anns)
    return FileResponse(
        zip_path,
        media_type="application/zip",
        filename=f"diagrams_{total_pages}pages_{total_crops}crops.zip",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma":        "no-cache",
            "Expires":       "0",
        },
    )


@app.get("/api/crop/{image_id}/download")
async def download_crops_zip(image_id: str, user: dict = Depends(get_current_user)):
    user_id = user["id"]
    ann = get_annotation(image_id, user_id)
    if not ann:
        raise HTTPException(404, "Image not found")

    crop_dir = user_crop_dir(user_id, image_id)
    if not os.path.exists(crop_dir) or not os.listdir(crop_dir):
        raise HTTPException(400, "No crops found — run /api/crop/{image_id} first")

    zip_path = os.path.join(user_crop_root(user_id), f"{image_id}_crops.zip")
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for fname in os.listdir(crop_dir):
            if fname.lower().endswith(".png"):
                zf.write(os.path.join(crop_dir, fname), fname)

    return FileResponse(
        zip_path,
        media_type="application/zip",
        filename=f"crops_{ann.get('original_name','paper')}.zip",
        headers={
            "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
            "Pragma":        "no-cache",
            "Expires":       "0",
        },
    )


# ── Delete helpers ───────────────────────────────────────────────────────────

def _force_remove(path: str, retries: int = 5, delay: float = 0.25) -> None:
    for attempt in range(retries):
        try:
            os.remove(path)
            return
        except PermissionError:
            if attempt < retries - 1:
                time.sleep(delay)
            else:
                print(f"⚠️  Could not delete {path} after {retries} attempts")
        except FileNotFoundError:
            return


def _force_rmtree(path: str, retries: int = 5, delay: float = 0.25) -> None:
    for attempt in range(retries):
        try:
            shutil.rmtree(path)
            return
        except PermissionError:
            if attempt < retries - 1:
                time.sleep(delay)
            else:
                print(f"⚠️  Could not rmtree {path} after {retries} attempts")
        except FileNotFoundError:
            return


def _purge_user_paper(user_id: int, image_id: str) -> None:
    """Delete the uploaded image + crops dir + zip for one paper."""
    ann = get_annotation(image_id, user_id)
    if ann and ann.get("filename"):
        img_path = os.path.join(user_upload_dir(user_id), ann["filename"])
        if os.path.exists(img_path):
            _force_remove(img_path)
    crop_dir = os.path.join(user_crop_root(user_id), image_id)
    if os.path.exists(crop_dir):
        _force_rmtree(crop_dir)
    stale_zip = os.path.join(user_crop_root(user_id), f"{image_id}_crops.zip")
    if os.path.exists(stale_zip):
        _force_remove(stale_zip)


@app.delete("/api/delete/{image_id}")
async def delete_one(image_id: str, user: dict = Depends(get_current_user)):
    user_id = user["id"]
    if not get_annotation(image_id, user_id):
        raise HTTPException(404, "Not found")
    _purge_user_paper(user_id, image_id)
    delete_annotation(image_id, user_id)
    return {"message": "Deleted", "image_id": image_id}


@app.delete("/api/delete-all")
async def delete_all(user: dict = Depends(get_current_user)):
    user_id = user["id"]
    image_ids = list_user_image_ids(user_id)
    for image_id in image_ids:
        try:
            _purge_user_paper(user_id, image_id)
        except Exception as e:
            print(f"⚠️  Failed purging {image_id}: {e}")
    deleted = delete_all_for_user(user_id)
    return {"message": "Cleared history", "deleted": deleted}


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
