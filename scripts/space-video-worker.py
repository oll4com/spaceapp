#!/usr/bin/env python3
"""Space Video pane worker: ONE JSON request on stdin, progress lines and one {"result": ...} line on stdout.

Run by scripts/space-video-engine.mjs as <toolsDir>/venv/bin/python -I scripts/space-video-worker.py. Ops:
  transcribe {path, language?, modelDir}       faster-whisper (CPU int8, VAD, word timestamps)
  scenes     {path, threshold}                 PySceneDetect ContentDetector
  faces      {path, shots:[{start,end}], modelPath}  OpenCV YuNet, 4 frames per shot, median face centre (0.5,0.5 when none)
  tts        {engine, text, voice, language, out, modelDir}  kokoro-onnx, or Chatterbox when installed
Each op imports its libraries when it runs, so a missing optional package fails only that op. Library output goes to
stderr; only this worker's JSON lines reach stdout. Errors: {"error": "..."} and exit 1.
"""
import json
import os
import statistics
import sys

OUT = sys.stdout
sys.stdout = sys.stderr  # whatever a library prints must not break the JSON protocol

KOKORO_LANGS = {"en": "en-us", "en-us": "en-us", "en-gb": "en-gb", "fr": "fr-fr", "ja": "ja", "hi": "hi", "zh": "cmn", "cmn": "cmn",
                "es": "es", "it": "it", "pt": "pt-br", "pt-br": "pt-br"}


def emit(**message):
    OUT.write(json.dumps(message) + "\n")
    OUT.flush()


def progress(pct, message):
    emit(progress=round(min(100, max(0, pct))), message=message)


def transcribe(req):
    from faster_whisper import WhisperModel

    model = WhisperModel(req["modelDir"], device="cpu", compute_type="int8")
    segments, info = model.transcribe(req["path"], language=req.get("language"), vad_filter=True, word_timestamps=True, beam_size=5)
    out = []
    for seg in segments:
        out.append({"start": seg.start, "end": seg.end, "text": seg.text,
                    "words": [{"start": w.start, "end": w.end, "word": w.word} for w in (seg.words or [])]})
        if info.duration:
            progress(99 * seg.end / info.duration, f"{seg.end:.0f} s of {info.duration:.0f} s")
    return {"language": info.language, "durationSec": info.duration, "segments": out}


def scenes(req):
    from scenedetect import ContentDetector, SceneManager, open_video

    video = open_video(req["path"])
    manager = SceneManager()
    manager.add_detector(ContentDetector(threshold=float(req.get("threshold", 27))))
    manager.detect_scenes(video, show_progress=False)
    return {"scenes": [{"start": start.get_seconds(), "end": end.get_seconds()} for start, end in manager.get_scene_list()]}


def faces(req):
    import cv2

    capture = cv2.VideoCapture(req["path"])
    if not capture.isOpened():
        raise RuntimeError("the video could not be opened")
    width, height = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH)), int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    scale = min(1.0, 640 / max(width, 1))
    size = (max(2, int(width * scale)), max(2, int(height * scale)))
    detector = cv2.FaceDetectorYN.create(req["modelPath"], "", size, score_threshold=0.6)
    shots = req.get("shots") or []
    result = []
    for index, shot in enumerate(shots):
        xs, ys = [], []
        for k in range(4):
            capture.set(cv2.CAP_PROP_POS_MSEC, (shot["start"] + (shot["end"] - shot["start"]) * (k + 0.5) / 4) * 1000)
            ok, frame = capture.read()
            if not ok:
                continue
            found = detector.detect(cv2.resize(frame, size))[1]
            if found is None or len(found) == 0:
                continue
            x, y, w, h = max(found, key=lambda f: f[2] * f[3])[:4]
            xs.append((x + w / 2) / size[0])
            ys.append((y + h / 2) / size[1])
        cx = statistics.median(xs) if xs else 0.5
        cy = statistics.median(ys) if ys else 0.5
        result.append({"start": shot["start"], "end": shot["end"], "cx": min(1.0, max(0.0, float(cx))), "cy": min(1.0, max(0.0, float(cy))), "faces": len(xs)})
        progress(100 * (index + 1) / len(shots), f"shot {index + 1} of {len(shots)}")
    capture.release()
    return result


def tts(req):
    text, out, language = req["text"], req["out"], str(req.get("language") or "en").lower()
    if req.get("engine") == "chatterbox":
        try:
            import pkg_resources  # noqa: F401
        except ImportError:
            # shortcut: setuptools >= 84.1 (the patched one) has no pkg_resources and resemble-perth 1.0.1 needs only resource_filename from it; drop once perth stops importing it.
            import importlib.resources, types
            sys.modules["pkg_resources"] = types.SimpleNamespace(resource_filename=lambda package, name: str(importlib.resources.files(package) / name))
        try:
            import soundfile
            from chatterbox.mtl_tts import ChatterboxMultilingualTTS
        except ImportError as error:
            raise RuntimeError(f"TTS_ENGINE_MISSING: Chatterbox is not installed (run space-video-tools-setup.mjs --install --with-chatterbox): {error}")
        model = ChatterboxMultilingualTTS.from_pretrained(device="cpu")
        wav = model.generate(text, language_id=language.split("-")[0])
        # soundfile, not torchaudio.save: torchaudio >= 2.9 saves only through torchcodec, which this venv does not carry.
        soundfile.write(out, wav.squeeze(0).cpu().numpy(), model.sr)
        return {"path": out, "sampleRate": model.sr}
    import soundfile
    from kokoro_onnx import Kokoro

    lang = KOKORO_LANGS.get(language)
    if not lang:
        raise RuntimeError(f"language {language} is not available in kokoro (one of {', '.join(sorted(KOKORO_LANGS))})")
    kokoro = Kokoro(os.path.join(req["modelDir"], "kokoro-v1.0.onnx"), os.path.join(req["modelDir"], "voices-v1.0.bin"))
    samples, rate = kokoro.create(text, voice=req.get("voice") or "af_sarah", speed=1.0, lang=lang)
    soundfile.write(out, samples, rate)
    return {"path": out, "sampleRate": rate}


OPS = {"transcribe": transcribe, "scenes": scenes, "faces": faces, "tts": tts}


def main():
    try:
        request = json.loads(sys.stdin.readline() or "{}")
        op = OPS.get(request.get("op"))
        if op is None:
            raise RuntimeError("op must be one of " + ", ".join(OPS))
        emit(result=op(request))
    except Exception as error:  # noqa: BLE001 - every failure is reported as one JSON line
        emit(error=f"{type(error).__name__}: {error}"[:1000])
        sys.exit(1)


if __name__ == "__main__":
    main()
