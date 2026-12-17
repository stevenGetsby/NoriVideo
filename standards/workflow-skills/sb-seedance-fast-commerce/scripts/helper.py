#!/usr/bin/env python3
"""S4 storyboard validator: checks 6-section prompt structure, quote-@ leaks, duration budget, and asset id whitelist."""
import json
import re
import sys


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    shots = payload.get("shots")
    if not isinstance(shots, list) or len(shots) == 0:
        errors.append("shots 必须为非空数组")
        shots = []

    available_ids = payload.get("availableAssetIds")
    whitelist = set(str(x).strip() for x in available_ids) if isinstance(available_ids, list) else None
    max_shot_sec = payload.get("maxShotDurationSec")
    target_total = payload.get("targetTotalSec")

    total_sec = 0.0
    for idx, shot in enumerate(shots):
        if not isinstance(shot, dict):
            errors.append(f"shots[{idx}] 必须为对象")
            continue
        dur = shot.get("durationSec")
        if not isinstance(dur, (int, float)) or dur <= 0:
            errors.append(f"shots[{idx}].durationSec 非法")
        else:
            total_sec += float(dur)
            if isinstance(max_shot_sec, (int, float)) and max_shot_sec > 0 and float(dur) > float(max_shot_sec):
                errors.append(f"shots[{idx}] 时长 {dur}s 超过单镜上限 {max_shot_sec}s")

        vp = str(shot.get("videoPrompt") or "")
        if not vp.strip():
            errors.append(f"shots[{idx}] 缺少 videoPrompt")
            continue

        for marker in ("[出镜角色-物品-场景]", "【素材与场景状态】", "｜镜头1｜", "【关键锁定】"):
            if marker not in vp:
                warnings.append(f"shots[{idx}] 建议补全六段式区块 {marker}")

        for quoted in re.findall(r'["“][^"”]*["”]', vp):
            if "@" in quoted or re.search(r'图\d+', quoted):
                errors.append(f"shots[{idx}] 引号内台词禁止出现 @ 或 图N")

        refs = shot.get("referencedAssetIds")
        if refs is not None and not isinstance(refs, list):
            errors.append(f"shots[{idx}].referencedAssetIds 必须为数组")
        elif whitelist is not None and isinstance(refs, list):
            unknown = [str(r) for r in refs if str(r).strip() not in whitelist]
            if unknown:
                errors.append(f"shots[{idx}] 引用了不存在的资产 ID: {unknown}")

    if isinstance(target_total, (int, float)) and target_total > 0 and total_sec > 0:
        ratio = total_sec / float(target_total)
        if ratio < 0.85 or ratio > 1.15:
            warnings.append(f"分镜总时长 {total_sec:.1f}s 偏离目标 {float(target_total):.1f}s ±15% ({ratio:.2f}x)")

    return {
        "ok": len(errors) == 0,
        "shotCount": len(shots),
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
