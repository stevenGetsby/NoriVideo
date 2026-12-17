#!/usr/bin/env python3
"""S1 script_analysis validator: verifies beats, dialogueLines, delivery/span enums, and character cleanliness."""
import json
import sys

VALID_DELIVERIES = {"dialogue", "offscreen", "voiceover", "inner_monologue", "group"}
VALID_SPANS = {"single", "continues_from_prev", "continues_to_next", "cross_beat"}
NON_CHARACTER_SPEAKERS = {"旁白", "画外音", "内心独白", "说话人未明"}


def validate(payload: dict) -> dict:
    errors = []
    warnings = []
    beats = payload.get("beats")
    if not isinstance(beats, list) or len(beats) == 0:
        errors.append("beats 必须为非空数组")
        beats = []

    characters = payload.get("characters")
    if isinstance(characters, list):
        for ch in characters:
            if isinstance(ch, dict):
                name = str(ch.get("name") or "").strip()
                if name in NON_CHARACTER_SPEAKERS:
                    errors.append(f"characters 中不允许包含占位/旁白角色：{name}")

    total_lines = 0
    for idx, beat in enumerate(beats):
        if not isinstance(beat, dict):
            errors.append(f"beats[{idx}] 必须为对象")
            continue
        lines = beat.get("dialogueLines")
        if isinstance(lines, list):
            for l_idx, line in enumerate(lines):
                if not isinstance(line, dict):
                    continue
                total_lines += 1
                if not str(line.get("text") or "").strip():
                    errors.append(f"beats[{idx}].dialogueLines[{l_idx}] 缺少逐字台词 text")
                delivery = str(line.get("delivery") or "dialogue")
                if delivery not in VALID_DELIVERIES:
                    warnings.append(f"beats[{idx}].dialogueLines[{l_idx}] 非标准 delivery={delivery}")
                span = str(line.get("span") or "single")
                if span not in VALID_SPANS:
                    warnings.append(f"beats[{idx}].dialogueLines[{l_idx}] 非标准 span={span}")

    return {
        "ok": len(errors) == 0,
        "beatCount": len(beats),
        "dialogueLineCount": total_lines,
        "errors": errors,
        "warnings": warnings,
    }


if __name__ == "__main__":
    raw = sys.stdin.read().strip() or "{}"
    data = json.loads(raw)
    result = validate(data if isinstance(data, dict) else {})
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)
