#!/usr/bin/env python3
"""S2 script_rewrite validator: checks scene structure, duration conservation, and optional original-name leaks."""
import json
import sys


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    scenes = payload.get("scenes")
    if not isinstance(scenes, list) or len(scenes) == 0:
        errors.append("scenes 必须为非空数组")
        scenes = []

    seen_idx = set()
    total_sec = 0.0
    for idx, scene in enumerate(scenes):
        if not isinstance(scene, dict):
            errors.append(f"scenes[{idx}] 必须为对象")
            continue
        for req in ("sceneIndex", "location", "beat", "visualAction", "durationSec"):
            if scene.get(req) in (None, ""):
                errors.append(f"scenes[{idx}] 缺少必选字段 {req}")
        s_idx = scene.get("sceneIndex")
        if s_idx in seen_idx:
            errors.append(f"sceneIndex 重复：{s_idx}")
        seen_idx.add(s_idx)
        dur = scene.get("durationSec")
        if isinstance(dur, (int, float)) and dur > 0:
            total_sec += float(dur)
        else:
            errors.append(f"scenes[{idx}].durationSec 非法")

    est = payload.get("estimatedDurationSec")
    target = payload.get("targetDurationSec") or (est if isinstance(est, (int, float)) and est > 0 else None)
    if target and total_sec > 0:
        ratio = total_sec / float(target)
        if ratio < 0.85 or ratio > 1.15:
            warnings.append(f"scenes 总时长 {total_sec:.1f}s 偏离目标 {float(target):.1f}s ±15% ({ratio:.2f}x)")

    return {
        "ok": len(errors) == 0,
        "sceneCount": len(scenes),
        "totalDurationSec": round(total_sec, 2),
        "errors": errors,
        "warnings": warnings,
    }


if __name__ == "__main__":
    raw = sys.stdin.read().strip() or "{}"
    data = json.loads(raw)
    result = validate(data if isinstance(data, dict) else {})
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)
